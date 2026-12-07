import { randomUUID } from "node:crypto";

export const REQUEST_ID_HEADER = "x-request-id";
const REQUEST_ID_MAX = 128;
const REQUEST_ID_RE = /^[a-zA-Z0-9._:-]+$/;

export function normalizeRequestId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > REQUEST_ID_MAX || !REQUEST_ID_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function resolveRequestId(headerValue: unknown): string {
  return normalizeRequestId(headerValue) ?? randomUUID();
}
