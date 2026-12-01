export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAtMs: number;
}

export interface RateLimiter {
  consume(key: string, limit: number, windowMs: number): Promise<RateLimitResult>;
}

export class InMemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, number[]>();

  async consume(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const now = Date.now();
    const windowStart = now - windowMs;
    const timestamps = (this.buckets.get(key) ?? []).filter((ts) => ts > windowStart);

    if (timestamps.length >= limit) {
      const oldest = timestamps[0] ?? now;
      this.buckets.set(key, timestamps);
      return {
        allowed: false,
        remaining: 0,
        resetAtMs: oldest + windowMs
      };
    }

    timestamps.push(now);
    this.buckets.set(key, timestamps);
    return {
      allowed: true,
      remaining: Math.max(0, limit - timestamps.length),
      resetAtMs: now + windowMs
    };
  }
}

export const defaultRateLimiter = new InMemoryRateLimiter();
