import { openaiClient } from "./ai";

export const roleplayVoiceProviders = [
  "browser",
  "openai",
  "elevenlabs",
] as const;
export type RoleplayVoiceProvider = (typeof roleplayVoiceProviders)[number];

export const MAX_ROLEPLAY_SPEECH_TEXT_CODE_POINTS = 2_000;
export const MAX_ROLEPLAY_SPEECH_RESPONSE_BYTES = 5 * 1024 * 1024;
export const ROLEPLAY_SPEECH_TIMEOUT_MS = 20_000;
export const OPENAI_ROLEPLAY_SPEECH_MODEL = "tts-1";
export const OPENAI_ROLEPLAY_SPEECH_VOICE = "alloy";
export const ELEVENLABS_ROLEPLAY_SPEECH_MODEL = "eleven_multilingual_v2";
const ELEVENLABS_API_ORIGIN = "https://api.elevenlabs.io";

type VoiceEnvironment = {
  OPENAI_API_KEY?: string;
  ELEVENLABS_API_KEY?: string;
  ELEVENLABS_VOICE_ID?: string;
};

type OpenAiSpeechClient = {
  audio: {
    speech: {
      create(
        body: {
          input: string;
          model: string;
          voice: string;
          response_format: "mp3";
        },
        options: {
          signal: AbortSignal;
          timeout: number;
          maxRetries: number;
        },
      ): Promise<Response>;
    };
  };
};

type SynthesisOptions = {
  signal?: AbortSignal;
  environment?: VoiceEnvironment;
  openai?: OpenAiSpeechClient | null;
  fetchImpl?: typeof fetch;
};

export class RoleplayVoiceError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "RoleplayVoiceError";
  }
}

function configured(value: string | undefined, maximumLength = 10_000) {
  return Boolean(value?.trim() && value.trim().length <= maximumLength);
}

export function parseRoleplayVoiceProvider(
  value: unknown,
): RoleplayVoiceProvider | null {
  return typeof value === "string" &&
    (roleplayVoiceProviders as readonly string[]).includes(value)
    ? (value as RoleplayVoiceProvider)
    : null;
}

export function parseRoleplayVoicePreferenceBody(
  value: unknown,
): RoleplayVoiceProvider | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== "provider") return null;
  return parseRoleplayVoiceProvider((value as { provider?: unknown }).provider);
}

export function parseRoleplaySpeechRequest(value: unknown): number | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== "promptNumber") return null;
  const promptNumber = (value as { promptNumber?: unknown }).promptNumber;
  return Number.isInteger(promptNumber) &&
    (promptNumber as number) >= 1 &&
    (promptNumber as number) <= 5
    ? (promptNumber as number)
    : null;
}

export function availableRoleplayVoiceProviders(
  environment: VoiceEnvironment = process.env,
): RoleplayVoiceProvider[] {
  const providers: RoleplayVoiceProvider[] = ["browser"];
  if (configured(environment.OPENAI_API_KEY)) providers.push("openai");
  if (
    configured(environment.ELEVENLABS_API_KEY) &&
    configured(environment.ELEVENLABS_VOICE_ID, 200)
  )
    providers.push("elevenlabs");
  return providers;
}

export function getRoleplayVoiceSettings(
  savedValue: unknown,
  environment: VoiceEnvironment = process.env,
) {
  const savedProvider = parseRoleplayVoiceProvider(savedValue) ?? "browser";
  const availableProviders = availableRoleplayVoiceProviders(environment);
  return {
    savedProvider,
    effectiveProvider: availableProviders.includes(savedProvider)
      ? savedProvider
      : ("browser" as const),
    availableProviders,
  };
}

type PromptConversation = {
  status: string;
  maxTurns: number;
  openingPrompt: string;
};
type PromptTurn = {
  turnNumber: number;
  status: string;
  followup: string | null;
};

export function deriveActiveRoleplayPrompt(
  conversation: PromptConversation,
  history: readonly PromptTurn[],
): { promptNumber: number; text: string } | null {
  if (
    conversation.status !== "active" ||
    !Number.isInteger(conversation.maxTurns) ||
    history.length >= conversation.maxTurns ||
    history.some(
      (turn, index) =>
        turn.status !== "complete" || turn.turnNumber !== index + 1,
    )
  )
    return null;

  const text = history.length
    ? history.at(-1)?.followup
    : conversation.openingPrompt;
  if (typeof text !== "string" || !text.trim()) return null;
  return { promptNumber: history.length + 1, text };
}

function boundedSignal(external?: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (external?.aborted) abort();
  else external?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, ROLEPLAY_SPEECH_TIMEOUT_MS);
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      external?.removeEventListener("abort", abort);
    },
  };
}

async function boundedAudio(response: Response): Promise<Buffer> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > MAX_ROLEPLAY_SPEECH_RESPONSE_BYTES
  )
    throw new Error("response too large");

  if (!response.body) {
    const result = Buffer.from(await response.arrayBuffer());
    if (!result.length || result.length > MAX_ROLEPLAY_SPEECH_RESPONSE_BYTES)
      throw new Error("invalid response size");
    return result;
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_ROLEPLAY_SPEECH_RESPONSE_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error("response too large");
    }
    chunks.push(Buffer.from(value));
  }
  if (!total) throw new Error("empty response");
  return Buffer.concat(chunks, total);
}

function validAudioResponse(response: Response) {
  if (!response.ok) return false;
  const contentType = response.headers.get("content-type")?.toLowerCase();
  return (
    !contentType ||
    contentType.startsWith("audio/mpeg") ||
    contentType.startsWith("application/octet-stream")
  );
}

export async function synthesizeRoleplaySpeech(
  provider: RoleplayVoiceProvider,
  text: string,
  options: SynthesisOptions = {},
): Promise<Buffer> {
  const input = text.trim();
  if (!input)
    throw new RoleplayVoiceError("The active coach prompt is empty.", 400);
  if ([...input].length > MAX_ROLEPLAY_SPEECH_TEXT_CODE_POINTS)
    throw new RoleplayVoiceError(
      "The active coach prompt is too long for speech playback.",
      413,
    );

  const environment = options.environment ?? process.env;
  const available = availableRoleplayVoiceProviders(environment);
  if (provider === "browser" || !available.includes(provider))
    throw new RoleplayVoiceError(
      "The selected cloud voice is unavailable on this server.",
      409,
    );

  const request = boundedSignal(options.signal);
  try {
    let response: Response;
    if (provider === "openai") {
      const client =
        options.openai ??
        (openaiClient as unknown as OpenAiSpeechClient | null);
      if (!client) throw new Error("unconfigured");
      response = await client.audio.speech.create(
        {
          input,
          model: OPENAI_ROLEPLAY_SPEECH_MODEL,
          voice: OPENAI_ROLEPLAY_SPEECH_VOICE,
          response_format: "mp3",
        },
        {
          signal: request.signal,
          timeout: ROLEPLAY_SPEECH_TIMEOUT_MS,
          maxRetries: 0,
        },
      );
    } else {
      const voiceId = environment.ELEVENLABS_VOICE_ID!.trim();
      const endpoint = new URL(
        `/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
        ELEVENLABS_API_ORIGIN,
      );
      endpoint.searchParams.set("output_format", "mp3_44100_128");
      response = await (options.fetchImpl ?? fetch)(endpoint, {
        method: "POST",
        redirect: "error",
        signal: request.signal,
        headers: {
          Accept: "audio/mpeg",
          "Content-Type": "application/json",
          "xi-api-key": environment.ELEVENLABS_API_KEY!.trim(),
        },
        body: JSON.stringify({
          text: input,
          model_id: ELEVENLABS_ROLEPLAY_SPEECH_MODEL,
        }),
      });
    }

    if (!validAudioResponse(response)) throw new Error("invalid response");
    return await boundedAudio(response);
  } catch (error) {
    if (error instanceof RoleplayVoiceError) throw error;
    throw new RoleplayVoiceError(
      "Roleplay voice is temporarily unavailable. Try again.",
      502,
    );
  } finally {
    request.cleanup();
  }
}
