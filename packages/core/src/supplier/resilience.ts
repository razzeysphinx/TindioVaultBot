export class TokenBucketRateLimiter {
  private tokens: number;
  private lastRefillMs: number;
  private readonly capacity: number;
  private readonly refillPerSecond: number;

  constructor(ratePerSecond: number, burstCapacity?: number) {
    this.refillPerSecond = Math.max(0.1, ratePerSecond);
    this.capacity = Math.max(1, burstCapacity ?? Math.ceil(this.refillPerSecond));
    this.tokens = this.capacity;
    this.lastRefillMs = Date.now();
  }

  async acquire(): Promise<void> {
    while (true) {
      this.refill();
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      const waitMs = Math.ceil(((1 - this.tokens) / this.refillPerSecond) * 1000);
      await new Promise((resolve) => setTimeout(resolve, Math.max(10, waitMs)));
    }
  }

  private refill(): void {
    const now = Date.now();
    const elapsedSec = (now - this.lastRefillMs) / 1000;
    if (elapsedSec > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + elapsedSec * this.refillPerSecond);
      this.lastRefillMs = now;
    }
  }
}

export class SupplierCircuitOpenError extends Error {
  constructor(message = "Supplier API circuit breaker is OPEN due to upstream failures") {
    super(message);
  }
}

export class CircuitBreaker {
  private state: "CLOSED" | "OPEN" | "HALF_OPEN" = "CLOSED";
  private consecutiveFailures = 0;
  private openedAtMs = 0;
  private lastError: string | null = null;

  constructor(
    private readonly failureThreshold = 5,
    private readonly cooldownMs = 30_000
  ) {}

  assertReady(): void {
    if (this.state === "OPEN") {
      if (Date.now() - this.openedAtMs >= this.cooldownMs) {
        this.state = "HALF_OPEN";
      } else {
        throw new SupplierCircuitOpenError();
      }
    }
  }

  recordSuccess(): void {
    this.state = "CLOSED";
    this.consecutiveFailures = 0;
    this.lastError = null;
  }

  recordFailure(reason: string): void {
    this.consecutiveFailures += 1;
    this.lastError = reason;
    if (this.consecutiveFailures >= this.failureThreshold || this.state === "HALF_OPEN") {
      this.state = "OPEN";
      this.openedAtMs = Date.now();
    }
  }

  snapshot() {
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      lastError: this.lastError
    };
  }
}

/**
 * Retries strictly read-only, idempotent supplier calls.
 * NEVER wrap supplier purchase creation in blind retries.
 */
export async function safeRetryReadOnly<T>(
  operation: () => Promise<T>,
  options: { maxAttempts?: number; baseDelayMs?: number } = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 150;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts) break;
      const delay = baseDelayMs * 2 ** (attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}
