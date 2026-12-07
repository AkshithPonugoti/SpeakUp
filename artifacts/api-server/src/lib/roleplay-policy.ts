export function validRoleplayStart(value: unknown): value is {
  mode: "interview" | "conversation";
  scenario: string;
  maxTurns: number;
  clientKey?: string;
} {
  const v = value as Record<string, unknown> | null;
  return Boolean(
    v &&
    ["interview", "conversation"].includes(v.mode as string) &&
    typeof v.scenario === "string" &&
    v.scenario.trim().length >= 3 &&
    v.scenario.length <= 500 &&
    Number.isInteger(v.maxTurns) &&
    (v.maxTurns as number) >= 3 &&
    (v.maxTurns as number) <= 5,
  );
}
export const MAX_RESPONSE_LATENCY_MS = 30 * 60 * 1000;
export type RoleplayLatencyOrigin = "prompt_display" | "speech_end";
export type RoleplayResponseTiming = {
  responseLatencyMs: number | null;
  latencyOrigin: RoleplayLatencyOrigin | null;
};

export function normalizeResponseTiming(
  value: unknown,
): RoleplayResponseTiming | null {
  const v = value as Record<string, unknown> | null;
  if (!v) return null;
  const responseLatencyMs = v.responseLatencyMs;
  const latencyOrigin = v.latencyOrigin;
  if (responseLatencyMs == null && latencyOrigin == null)
    return { responseLatencyMs: null, latencyOrigin: null };
  if (
    typeof responseLatencyMs !== "number" ||
    !Number.isFinite(responseLatencyMs) ||
    responseLatencyMs < 0 ||
    !["prompt_display", "speech_end"].includes(latencyOrigin as string)
  )
    return null;
  return {
    responseLatencyMs: Math.min(
      MAX_RESPONSE_LATENCY_MS,
      Math.round(responseLatencyMs),
    ),
    latencyOrigin: latencyOrigin as RoleplayLatencyOrigin,
  };
}
export function validTurn(value: unknown): value is {
  clientKey: string;
  answer: string;
  source?: "typed" | "recorded";
  responseLatencyMs?: number | null;
  latencyOrigin?: RoleplayLatencyOrigin | null;
} {
  const v = value as Record<string, unknown> | null;
  return Boolean(
    v &&
    typeof v.clientKey === "string" &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(v.clientKey) &&
    typeof v.answer === "string" &&
    v.answer.trim().length >= 1 &&
    v.answer.length <= 8000 &&
    (!v.source || ["typed", "recorded"].includes(v.source as string)) &&
    normalizeResponseTiming(v) !== null,
  );
}
export function turnDisposition(
  existing: { clientKey: string; answer: string; status: string },
  key: string,
  answer: string,
) {
  if (existing.clientKey !== key || existing.answer !== answer.trim())
    return "conflict";
  return existing.status === "failed" ? "retry" : "existing";
}
