import { spawnSync } from "node:child_process";

const envFile = process.argv[2];
if (!envFile) throw new Error("Pass dedicated smoke env path");

function compose(...args) {
  const r = spawnSync("docker", ["compose", "--env-file", envFile, "-f", "compose.staging.yml", ...args], {
    encoding: "utf8",
    timeout: 60_000
  });
  if (r.status !== 0 || r.error) {
    throw new Error(`Compose smoke command failed (${args.join(" ")})`);
  }
  return r.stdout.trim();
}

function composeRaw(...args) {
  return spawnSync("docker", ["compose", "--env-file", envFile, "-f", "compose.staging.yml", ...args], {
    encoding: "utf8",
    timeout: 60_000
  });
}

async function waitForHealthStatus(expectedStatus, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const probe = composeRaw(
      "exec",
      "-T",
      "web",
      "node",
      "-e",
      `
      (async () => {
        const res = await fetch('http://127.0.0.1:3000/api/health', { signal: AbortSignal.timeout(4000) });
        const body = await res.json();
        console.log(JSON.stringify({ status: res.status, keys: Object.keys(body), ok: body.ok, cc: res.headers.get('cache-control') }));
      })().catch(() => { process.exitCode = 1; });
      `
    );
    if (probe.status === 0 && probe.stdout.trim()) {
      try {
        const parsed = JSON.parse(probe.stdout.trim().split(/\r?\n/).at(-1));
        if (parsed.status === expectedStatus) {
          if (expectedStatus === 503 && parsed.ok !== false) {
            throw new Error("Expected ok=false on 503");
          }
          if (expectedStatus === 200 && (parsed.ok !== true || parsed.keys.some((k) => !["ok", "service", "timestamp"].includes(k)))) {
            throw new Error("Unexpected 200 /api/health keys");
          }
          return parsed;
        }
      } catch {
        // retry until timeout
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for /api/health HTTP ${expectedStatus}`);
}

// 1. Negative init guards: unapproved init and unexpected DB refusal must exit non-zero before services run
const blockedInit = composeRaw("run", "--rm", "-T", "-e", "P06_INIT_APPROVED=false", "init");
if (blockedInit.status === 0) {
  throw new Error("Init script did not fail when P06_INIT_APPROVED=false");
}
const wrongDbInit = composeRaw(
  "run",
  "--rm",
  "-T",
  "-e",
  "DATABASE_URL=postgresql://staging:bad@postgres:5432/not_staging?schema=public",
  "init"
);
if (wrongDbInit.status === 0) {
  throw new Error("Init script did not fail on non-staging database URL");
}

// 2. Verify live web readiness, dev bypass disablement, SSR home, worker heartbeat, and seeded mock safety
const webCheck = `
const { createHmac } = require('node:crypto');
(async () => {
  const base = 'http://127.0.0.1:3000';
  const h = await fetch(base + '/api/health');
  const hj = await h.json();
  if (h.status !== 200 || hj.ok !== true || hj.service !== 'tindiovault-web' || Object.keys(hj).some((k) => !['ok', 'service', 'timestamp'].includes(k))) {
    throw new Error('health');
  }
  const devSession = await fetch(base + '/api/miniapp/dev-session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}'
  });
  if (devSession.status !== 403) throw new Error('dev-session gate');

  const unauthSim = await fetch(base + '/api/miniapp/checkout/dev-simulate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}'
  });
  if (unauthSim.status !== 401) throw new Error('dev-simulate unauth gate');

  const bypassBoot = await fetch(base + '/api/miniapp/bootstrap', {
    headers: { 'x-dev-telegram-id': '9900112233' }
  });
  if (bypassBoot.status !== 401) throw new Error('header bypass gate');

  // Sign valid initData using container BOT_TOKEN to prove dev-simulate hits the 403 production gate cleanly
  const params = new URLSearchParams();
  params.set('auth_date', String(Math.floor(Date.now() / 1000)));
  params.set('query_id', 'AAHdF6IQAAAAAN0XohDhrOrc');
  params.set('user', JSON.stringify({ id: '9900112233', username: 'p06_smoke', first_name: 'Smoke', language_code: 'en' }));
  const pairs = [...params.entries()].map(([k, v]) => k + '=' + v).sort((a, b) => a.localeCompare(b)).join('\\n');
  const secret = createHmac('sha256', 'WebAppData').update(process.env.BOT_TOKEN).digest();
  params.set('hash', createHmac('sha256', secret).update(pairs).digest('hex'));
  const signedSim = await fetch(base + '/api/miniapp/checkout/dev-simulate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-init-data': params.toString() },
    body: JSON.stringify({ orderId: 'nonexistent' })
  });
  if (signedSim.status !== 403) throw new Error('dev-simulate signed 403 gate');

  const home = await fetch(base);
  if (!home.ok) throw new Error('home');
  console.log('P06_WEB_SMOKE_OK');
})().catch(() => { process.exitCode = 1; });
`;
if (!compose("exec", "-T", "web", "node", "-e", webCheck).includes("P06_WEB_SMOKE_OK")) {
  throw new Error("Web smoke missing success");
}

const verifySql = `SELECT (EXISTS (SELECT 1 FROM "WorkerHeartbeat" WHERE id='worker-primary' AND "lastSeenAt" > NOW()-INTERVAL '120 seconds') AND (SELECT COUNT(*) FROM "Product" WHERE "supplierSource"='mock') >= 5 AND NOT EXISTS (SELECT 1 FROM "BusinessSetting" WHERE "livePaymentsEnabled" OR "liveSupplierPurchasesEnabled"))::int;`;
let ok = false;
for (let i = 0; i < 30; i++) {
  if (compose("exec", "-T", "postgres", "psql", "-U", "staging", "-d", "tindiovault_staging", "-Atc", verifySql) === "1") {
    ok = true;
    break;
  }
  await new Promise((r) => setTimeout(r, 2000));
}
if (!ok) throw new Error("Worker heartbeat or seeded safety state not verified");

// 3. Re-running init on already-initialized mock staging database must remain idempotent
compose("run", "--rm", "-T", "init");

// 4. Redis outage readiness failure (503) & recovery (200)
compose("stop", "redis");
await waitForHealthStatus(503);
compose("start", "redis");
await waitForHealthStatus(200);

// 5. PostgreSQL outage readiness failure (503) & recovery (200)
compose("stop", "postgres");
await waitForHealthStatus(503);
compose("start", "postgres");
await waitForHealthStatus(200);

// 6. Worker restart updates heartbeat & preserves seeded mock catalog
const beforeHb = compose(
  "exec",
  "-T",
  "postgres",
  "psql",
  "-U",
  "staging",
  "-d",
  "tindiovault_staging",
  "-Atc",
  'SELECT EXTRACT(EPOCH FROM "lastSeenAt") FROM "WorkerHeartbeat" WHERE id=\'worker-primary\';'
);
compose("restart", "worker");
let restartedOk = false;
for (let i = 0; i < 30; i++) {
  const afterHb = compose(
    "exec",
    "-T",
    "postgres",
    "psql",
    "-U",
    "staging",
    "-d",
    "tindiovault_staging",
    "-Atc",
    'SELECT EXTRACT(EPOCH FROM "lastSeenAt") FROM "WorkerHeartbeat" WHERE id=\'worker-primary\';'
  );
  const catalogCount = compose(
    "exec",
    "-T",
    "postgres",
    "psql",
    "-U",
    "staging",
    "-d",
    "tindiovault_staging",
    "-Atc",
    'SELECT COUNT(*)::int FROM "Product" WHERE "supplierSource"=\'mock\';'
  );
  if (Number(afterHb) > Number(beforeHb) && Number(catalogCount) >= 5) {
    restartedOk = true;
    break;
  }
  await new Promise((r) => setTimeout(r, 1500));
}
if (!restartedOk) throw new Error("Worker restart heartbeat or persisted catalog check failed");

console.log("P06_CONTAINER_SMOKE_OK");
