import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const file = process.argv[2];
if (!file || !file.endsWith(".env.p06-smoke")) {
  throw new Error("Disposable fixture required");
}
const env = parseEnv(readFileSync(file, "utf8"));
const token = env.P06_FAKE_BOT_TOKEN;
assert(token);

async function isHostLoopbackReachable() {
  try {
    await fetch("http://127.0.0.1:3300/api/health", {
      redirect: "manual",
      signal: AbortSignal.timeout(1500)
    });
    return true;
  } catch {
    return false;
  }
}

async function runHostChecks(base) {
  const req = (path, opts = {}) =>
    fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(5000), ...opts });
  function signed(id) {
    const p = new URLSearchParams({
      auth_date: String(Math.floor(Date.now() / 1000)),
      user: JSON.stringify({ id, username: "p07_fixture", first_name: "Fixture" })
    });
    const data = [...p.entries()]
      .map(([k, v]) => `${k}=${v}`)
      .sort((a, b) => a.localeCompare(b))
      .join("\n");
    const key = createHmac("sha256", "WebAppData").update(token).digest();
    p.set("hash", createHmac("sha256", key).update(data).digest("hex"));
    return { "x-telegram-init-data": p.toString() };
  }

  let ready = false;
  for (let i = 0; i < 30; i++) {
    try {
      if ((await req("/api/health")).status === 200) {
        ready = true;
        break;
      }
    } catch {
      /* starting */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  assert(ready);

  for (const path of [
    "/admin",
    "/admin?_rsc=p07check",
    "/admin/login",
    "/admin/login?_rsc=p07check",
    "/api/admin/overview",
    "/api/admin/health",
    "/api/admin/auth/me",
    "/api/admin/auth/login"
  ]) {
    const res = await req(path);
    assert.equal(res.status, 404, `GET ${path} expected 404 got ${res.status}`);
  }

  // Trailing-slash redirects, encoded paths & non-GET admin mutations must also resolve to 404 with zero admin data or cookies
  for (const path of [
    "/admin/",
    "/admin/login/",
    "/api/admin/overview/",
    "/%61dmin",
    "/%61dmin/login",
    "/api/%61dmin/overview"
  ]) {
    const manualRes = await req(path);
    assert.ok(
      manualRes.status === 404 || manualRes.status === 308 || manualRes.status === 307,
      `GET ${path} unexpected manual status ${manualRes.status}`
    );
    assert.equal(manualRes.headers.get("set-cookie"), null);
    const followedRes = await fetch(base + path, {
      redirect: "follow",
      signal: AbortSignal.timeout(5000)
    });
    assert.equal(followedRes.status, 404, `Followed GET ${path} expected 404 got ${followedRes.status}`);
  }
  for (const path of [
    "/api/admin/auth/login",
    "/api/admin/auth/logout",
    "/api/supplier/webhook",
    "/api/admin/settings",
    "/api/admin/products"
  ]) {
    const res = await req(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}"
    });
    assert.equal(res.status, 404, `POST ${path} expected 404 got ${res.status}`);
    if (path === "/api/admin/auth/login") {
      assert.equal(res.headers.get("set-cookie"), null);
    }
  }

  const home = await req("/");
  assert.equal(home.status, 200);
  assert.match(home.headers.get("x-robots-tag") ?? "", /noindex/);
  const homeHtml = await home.text();
  assert.match(homeHtml, /private test store/);
  assert.doesNotMatch(homeHtml, /\/admin/);

  const miniPage = await req("/miniapp");
  assert.equal(miniPage.status, 200);
  assert.match(miniPage.headers.get("x-robots-tag") ?? "", /noindex/);

  assert.equal((await req("/api/miniapp/bootstrap")).status, 401);
  assert.equal(
    (await req("/api/miniapp/bootstrap", { headers: { "x-dev-telegram-id": "9900112233" } })).status,
    401
  );
  assert.equal((await req("/api/miniapp/bootstrap", { headers: signed(9900112244) })).status, 403);
  const allowed = await req("/api/miniapp/bootstrap", { headers: signed(9900112233) });
  assert.equal(allowed.status, 200);
  const data = await allowed.json();
  assert.equal(data.flags.livePaymentsEnabled, false);
  assert.equal(data.flags.canDevSimulatePayment, false);
  assert.equal(data.flags.supplierMode, "mock");

  const sim = await req("/api/miniapp/checkout/dev-simulate", {
    method: "POST",
    headers: { ...signed(9900112233), "content-type": "application/json" },
    body: "{}"
  });
  assert.equal(sim.status, 403);
  assert.equal(
    (
      await req("/api/telegram/webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      })
    ).status,
    401
  );
  console.log("P07_HOSTED_ACCESS_SMOKE_OK");
}

if (await isHostLoopbackReachable()) {
  await runHostChecks("http://127.0.0.1:3300");
} else {
  // Internal Docker network blocks host port binding; run identical checks against 127.0.0.1:3000 inside the container.
  const inContainerScript = `
    const assert = require('node:assert/strict');
    const { createHmac } = require('node:crypto');
    (async () => {
      const base = 'http://127.0.0.1:3000';
      const token = process.env.BOT_TOKEN;
      assert(token);
      const req = (path, opts = {}) => fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(5000), ...opts });
      function signed(id) {
        const p = new URLSearchParams({
          auth_date: String(Math.floor(Date.now() / 1000)),
          user: JSON.stringify({ id, username: 'p07_fixture', first_name: 'Fixture' })
        });
        const data = [...p.entries()].map(([k, v]) => k + '=' + v).sort((a, b) => a.localeCompare(b)).join('\\n');
        const key = createHmac('sha256', 'WebAppData').update(token).digest();
        p.set('hash', createHmac('sha256', key).update(data).digest('hex'));
        return { 'x-telegram-init-data': p.toString() };
      }
      let ready = false;
      for (let i = 0; i < 30; i++) {
        try { if ((await req('/api/health')).status === 200) { ready = true; break; } } catch {}
        await new Promise((r) => setTimeout(r, 1000));
      }
      assert(ready);
      for (const path of ['/admin', '/admin?_rsc=p07check', '/admin/login', '/admin/login?_rsc=p07check', '/api/admin/overview', '/api/admin/health', '/api/admin/auth/me', '/api/admin/auth/login']) {
        const res = await req(path);
        assert.equal(res.status, 404, 'GET ' + path + ' expected 404 got ' + res.status);
      }
      for (const path of ['/admin/', '/admin/login/', '/api/admin/overview/', '/%61dmin', '/%61dmin/login', '/api/%61dmin/overview']) {
        const manualRes = await req(path);
        assert.ok(manualRes.status === 404 || manualRes.status === 308 || manualRes.status === 307, 'GET ' + path + ' unexpected manual status ' + manualRes.status);
        assert.equal(manualRes.headers.get('set-cookie'), null);
        const followedRes = await fetch(base + path, { redirect: 'follow', signal: AbortSignal.timeout(5000) });
        assert.equal(followedRes.status, 404, 'Followed GET ' + path + ' expected 404 got ' + followedRes.status);
      }
      for (const path of ['/api/admin/auth/login', '/api/admin/auth/logout', '/api/supplier/webhook', '/api/admin/settings', '/api/admin/products']) {
        const res = await req(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
        assert.equal(res.status, 404, 'POST ' + path + ' expected 404 got ' + res.status);
        if (path === '/api/admin/auth/login') assert.equal(res.headers.get('set-cookie'), null);
      }
      const home = await req('/');
      assert.equal(home.status, 200);
      assert.match(home.headers.get('x-robots-tag') ?? '', /noindex/);
      const homeHtml = await home.text();
      assert.match(homeHtml, /private test store/);
      assert.doesNotMatch(homeHtml, /\\/admin/);
      const miniPage = await req('/miniapp');
      assert.equal(miniPage.status, 200);
      assert.match(miniPage.headers.get('x-robots-tag') ?? '', /noindex/);
      assert.equal((await req('/api/miniapp/bootstrap')).status, 401);
      assert.equal((await req('/api/miniapp/bootstrap', { headers: { 'x-dev-telegram-id': '9900112233' } })).status, 401);
      assert.equal((await req('/api/miniapp/bootstrap', { headers: signed(9900112244) })).status, 403);
      const allowed = await req('/api/miniapp/bootstrap', { headers: signed(9900112233) });
      assert.equal(allowed.status, 200);
      const data = await allowed.json();
      assert.equal(data.flags.livePaymentsEnabled, false);
      assert.equal(data.flags.canDevSimulatePayment, false);
      assert.equal(data.flags.supplierMode, 'mock');
      const sim = await req('/api/miniapp/checkout/dev-simulate', { method: 'POST', headers: { ...signed(9900112233), 'content-type': 'application/json' }, body: '{}' });
      assert.equal(sim.status, 403);
      assert.equal((await req('/api/telegram/webhook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
      console.log('P07_HOSTED_ACCESS_SMOKE_OK');
    })().catch((err) => { console.error(err?.message ?? err); process.exitCode = 1; });
  `;
  const r = spawnSync(
    "docker",
    ["compose", "--env-file", file, "-f", "compose.staging.yml", "-f", "compose.p07-test.yml", "exec", "-T", "web", "node", "-"],
    { input: inContainerScript, encoding: "utf8", timeout: 60_000 }
  );
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.status !== 0 || r.error || !r.stdout.includes("P07_HOSTED_ACCESS_SMOKE_OK")) {
    throw new Error("In-container P07 hosted access smoke failed");
  }
}
