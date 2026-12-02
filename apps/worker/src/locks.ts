import { randomBytes } from "node:crypto";
import type { Redis } from "ioredis";

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

export async function withRedisLease<T>(
  redis: Redis,
  lockKey: string,
  ttlMs: number,
  fn: () => Promise<T>
): Promise<{ acquired: boolean; result?: T }> {
  const token = randomBytes(16).toString("hex");
  const ok = await redis.set(lockKey, token, "PX", ttlMs, "NX");
  if (ok !== "OK") {
    return { acquired: false };
  }

  try {
    const result = await fn();
    return { acquired: true, result };
  } finally {
    await redis.eval(RELEASE_LOCK_LUA, 1, lockKey, token).catch(() => undefined);
  }
}

export async function acquireDistributedRateLimit(
  redis: Redis,
  bucketKey: string,
  maxPerSecond: number
): Promise<void> {
  if (maxPerSecond < 1) {
    // Support fractional limits such as 0.45 rps (~27/min, safely under 30/min)
    const maxPerMinute = Math.max(1, Math.floor(maxPerSecond * 60));
    while (true) {
      const minWindow = Math.floor(Date.now() / 60_000);
      const key = `${bucketKey}:m:${minWindow}`;
      const count = await redis.incr(key);
      if (count === 1) {
        await redis.pexpire(key, 65_000);
      }
      if (count <= maxPerMinute) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  const limit = Math.max(1, Math.floor(maxPerSecond));
  while (true) {
    const secWindow = Math.floor(Date.now() / 1000);
    const key = `${bucketKey}:${secWindow}`;
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.pexpire(key, 1500);
    }
    if (count <= limit) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
