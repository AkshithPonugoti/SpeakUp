export const DEFAULT_GEMINI_MODEL_CHAIN = Object.freeze([
  "gemini-2.0-flash",
  "gemini-1.5-flash",
] as const);

const MAX_GEMINI_MODELS = 4;
const MAX_MODEL_NAME_LENGTH = 80;
const EXPLICIT_GEMINI_MODEL =
  /^gemini-[1-9]\d*\.\d+-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FLOATING_MODEL_MARKER =
  /(?:^|-)(?:latest|preview|experimental|exp)(?:-|$)/;

export function isExplicitGeminiModel(model: string): boolean {
  return (
    model.length <= MAX_MODEL_NAME_LENGTH &&
    EXPLICIT_GEMINI_MODEL.test(model) &&
    !FLOATING_MODEL_MARKER.test(model)
  );
}

export function parseGeminiModelChain(
  configured = process.env.GEMINI_MODEL_CHAIN,
): readonly string[] {
  if (configured === undefined) return DEFAULT_GEMINI_MODEL_CHAIN;
  if (!configured.trim()) {
    throw new Error("GEMINI_MODEL_CHAIN must not be empty.");
  }

  const models = configured.split(",").map((model) => model.trim());
  if (
    models.length > MAX_GEMINI_MODELS ||
    models.some((model) => !model)
  ) {
    throw new Error(
      `GEMINI_MODEL_CHAIN must contain between 1 and ${MAX_GEMINI_MODELS} comma-separated models.`,
    );
  }
  if (models.some((model) => !isExplicitGeminiModel(model))) {
    throw new Error(
      "GEMINI_MODEL_CHAIN contains an unsafe or floating model name.",
    );
  }
  if (new Set(models).size !== models.length) {
    throw new Error("GEMINI_MODEL_CHAIN must not contain duplicate models.");
  }
  return Object.freeze(models);
}

export const geminiModelChain = parseGeminiModelChain();

export async function withGeminiModelFallback<T>(
  operation: (model: string) => Promise<T>,
  models: readonly string[] = geminiModelChain,
): Promise<{ value: T; model: string }> {
  let lastError: unknown;
  for (const model of models) {
    try {
      return { value: await operation(model), model };
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error("All configured Gemini models failed.", { cause: lastError });
}
