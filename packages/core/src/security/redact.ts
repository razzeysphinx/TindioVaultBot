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
  /private[-_]?key/i,
  /connection[-_]?code/i,
  /^codes$/i,
  /^keys$/i,
  /delivery[-_]?payload/i,
  /supplier[-_]?(api[-_]?)?(base[-_]?)?url/i,
  /buyer[-_]?info/i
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
    // Stock Lara connection codes, API keys, and unique supplier URLs
    .replace(/\bconn_[A-Za-z0-9+/=_-]+/g, "[REDACTED_CONNECTION_CODE]")
    .replace(/\bsk_[A-Za-z0-9_-]+/g, "[REDACTED_API_KEY]")
    .replace(/https:\/\/larastock\.store(?:\/[^\s"'<>]*)?/gi, "[REDACTED_SUPPLIER_URL]")
    // Database / Redis connection URLs with credentials
    .replace(
      /((?:postgres(?:ql)?|redis(?:s)?):\/\/)([^:@/\s]+):([^@/\s]+)@/gi,
      "$1[REDACTED]:[REDACTED]@"
    );
}

export function redactSecrets<T>(input: T, depth = 0): T {
  if (input === null || input === undefined) {
    return input;
  }
  if (depth > 8) {
    return "[REDACTED_DEEP_OBJECT]" as unknown as T;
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
