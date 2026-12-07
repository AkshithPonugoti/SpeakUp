export type ErrorCategory =
  | "timeout"
  | "connection"
  | "rate_limit"
  | "auth_config"
  | "invalid_response"
  | "provider_server"
  | "validation"
  | "cancelled"
  | "not_found"
  | "conflict"
  | "unknown";

const SENSITIVE_KEY = /authorization|cookie|token|secret|password|api[-_]?key|transcript|audio|body|prompt|content|messages|headers/i;

export function sanitizeErrorMessage(message: string, max = 240): string {
  const cleaned = message
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/g, "Bearer [redacted]")
    .replace(/sk-[A-Za-z0-9]{10,}/g, "[redacted]")
    .replace(/AIza[0-9A-Za-z\-_]{10,}/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > max ? `${cleaned.slice(0, max)}...` : cleaned;
}

export function errorStatus(error: unknown): number | undefined {
  const e = error as { status?: unknown; statusCode?: unknown; response?: { status?: unknown } } | null;
  const candidates = [e?.status, e?.statusCode, e?.response?.status];
  for (const c of candidates) if (typeof c === "number" && Number.isFinite(c)) return c;
  return undefined;
}

export function classifyError(error: unknown): ErrorCategory {
  const status = errorStatus(error);
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error ?? "");
  const lower = `${name} ${message}`.toLowerCase();
  if (name === "AbortError" || /abort|cancel/.test(lower)) return "cancelled";
  if (status === 408 || /timed?\s*out|deadline exceeded/.test(lower)) return "timeout";
  if (status === 429 || /rate.?limit|too many requests|quota|overloaded/.test(lower)) return "rate_limit";
  if (status === 401 || status === 403 || /api.?key|unauthorized|forbidden|authentication|not configured/.test(lower)) return "auth_config";
  if (status === 400 || status === 413 || status === 415 || status === 422 || /invalid|malformed|unsupported|validation|no speech detected|request body/.test(lower)) return "validation";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status !== undefined && status >= 500) return "provider_server";
  if (/econnreset|econnrefused|etimedout|enetunreach|enotfound|socket hang up|fetch failed|network error|connection (reset|error|lost|refused)/.test(lower)) return "connection";
  if (/invalid response|parse|json|unexpected token|empty response/.test(lower)) return "invalid_response";
  if (/service unavailable|temporarily unavailable|bad gateway/.test(lower)) return "provider_server";
  return "unknown";
}

export function safeErrorMeta(error: unknown) {
  const status = errorStatus(error);
  const category = classifyError(error);
  const message = error instanceof Error ? error.message : String(error ?? "unknown error");
  return {
    errorCategory: category,
    ...(status !== undefined ? { httpStatus: status } : {}),
    errorMessage: sanitizeErrorMessage(message),
  };
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}
