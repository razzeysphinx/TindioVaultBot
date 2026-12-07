import { createHash, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { Redis } from "ioredis";

const WINDOW_MS = 61_000;
const RESERVE = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local win = tonumber(ARGV[1])
local cap = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - win)
if redis.call('ZCARD', KEYS[1]) >= cap then
  local first = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return math.max(1, tonumber(first[2]) + win - now)
end
redis.call('ZADD', KEYS[1], now, ARGV[3])
redis.call('PEXPIRE', KEYS[1], win + 5000)
return 0
`;

let shared: { url: string; client: Redis; ready: Promise<void> } | undefined;

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Redis deadline exceeded")), ms);
    })
  ]).finally(() => clearTimeout(timer!));
}

async function getQuotaRedis(url: string): Promise<Redis> {
  if (shared && (shared.url !== url || shared.client.status === "end")) {
    shared.client.disconnect();
    shared = undefined;
  }
  if (!shared) {
    const client = new Redis(url, {
      lazyConnect: true,
      connectTimeout: 2000,
      commandTimeout: 2000,
      enableReadyCheck: false,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      autoResendUnfulfilledCommands: false,
      retryStrategy: () => null
    });
    client.on("error", () => { /* no raw connection errors or URL in logs */ });
    const ready = withDeadline(client.connect(), 2500).then(() => undefined);
    shared = { url, client, ready };
  }
  const current = shared;
  try {
    await current.ready;
    if (current.client.status !== "ready") throw new Error("Redis not ready");
    return current.client;
  } catch {
    current.client.disconnect();
    if (shared === current) shared = undefined;
    throw new Error("Shared supplier quota unavailable");
  }
}

export function closeSharedQuotaRedis(): void {
  shared?.client.disconnect();
  shared = undefined;
}

export async function pingSharedQuotaRedis(url: string): Promise<void> {
  try {
    const redis = await getQuotaRedis(url);
    if (await redis.ping() !== "PONG") throw new Error("Redis not ready");
  } catch {
    throw new Error("Shared Redis unavailable");
  }
}

// Export atomic primitive for tests against two independent actual Redis clients.
export async function reserveSupplierQuota(
  redis: Pick<Redis, "eval">,
  apiKey: string,
  rps: number
): Promise<number> {
  if (!apiKey || !Number.isFinite(rps) || rps <= 0) throw new Error("Invalid quota configuration");
  const cap = Math.max(1, Math.min(27, Math.floor(rps * 60)));
  const fingerprint = createHash("sha256").update(apiKey).digest("hex");
  const key = `tindiovault:supplier:rolling:v1:${fingerprint}`;
  const result = await redis.eval(RESERVE, 1, key, WINDOW_MS, cap, randomUUID());
  if (typeof result !== "number" || !Number.isSafeInteger(result) || result < 0 || result > WINDOW_MS) {
    throw new Error("Invalid Redis quota response");
  }
  return result;
}

export async function acquireSharedSupplierQuota(url: string, apiKey: string, rps: number): Promise<void> {
  const deadline = Date.now() + 8000;
  try {
    const redis = await getQuotaRedis(url);
    while (Date.now() < deadline) {
      const waitMs = await reserveSupplierQuota(redis, apiKey, rps);
      if (waitMs === 0) return;
      if (Date.now() + waitMs >= deadline) break;
      await sleep(Math.max(10, waitMs));
    }
  } catch {
    throw new Error("Shared supplier quota unavailable");
  }
  throw new Error("Shared supplier quota busy; no request sent");
}
