const SENSITIVE_KEY_PATTERNS = [
  /token/i,
  /secret/i,
  /password/i,
  /api[-_]?key/i,
  /authorization/i,
  /cookie/i,
  /encryption/i,
  /credential/i,
  /license/i,
  /voucher/i,
  /redeem/i,
  /private[-_]?key/i
];

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(key));
}

export function redactString(value: string): string {
  return value
    // Telegram bot tokens: 123456789:ABCdef...
    .replace(/\b\d{6,14}:[A-Za-z0-9_-]{25,}\b/g, "[REDACTED_BOT_TOKEN]")
    // Bearer headers
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    // Database / Redis connection URLs with credentials
    .replace(/((?:postgres(?:ql)?|redis(?:s)?):\/\/)([^:@/\s]+):([^@/\s]+)@/gi, "$1[REDACTED]:[REDACTED]@");
}

export function redactSecrets<T>(input: T, depth = 0): T {
  if (depth > 8 || input === null || input === undefined) {
    return input;
  }
  if (typeof input === "string") {
    return redactString(input) as unknown as T;
  }
  if (typeof input !== "object") {
    return input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => redactSecrets(item, depth + 1)) as unknown as T;
  }
  const output: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
    if (isSensitiveKey(key)) {
      output[key] = "[REDACTED]";
    } else {
      output[key] = redactSecrets(val, depth + 1);
    }
  }
  return output as T;
}
