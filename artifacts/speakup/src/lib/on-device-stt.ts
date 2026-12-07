export const ON_DEVICE_STT_AVAILABLE =
  typeof window !== "undefined" &&
  typeof navigator !== "undefined" &&
  "AI" in window &&
  typeof (window as any).AI?.createTextGenerator === "undefined";

export class OnDeviceSttError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OnDeviceSttError";
  }
}

export async function isOnDeviceSttSupported(): Promise<boolean> {
  try {
    const { env } = await import("@xenova/transformers");
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    return true;
  } catch {
    return false;
  }
}

export class WhisperTiny {
  private model: any = null;
  private loaded = false;

  async load(): Promise<void> {
    if (this.loaded) return;
    try {
      const { pipeline } = await import("@xenova/transformers");
      this.model = await pipeline(
        "automatic-speech-recognition",
        "Xenova/whisper-tiny",
        { quantized: true },
      );
      this.loaded = true;
    } catch (cause) {
      throw new OnDeviceSttError(
        `Failed to load on-device Whisper: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  }

  async transcribe(
    audioBuffer: Float32Array,
    sampleRate: number,
  ): Promise<{ text: string }> {
    if (!this.loaded || !this.model) await this.load();
    try {
      const output = await this.model(
        { array: audioBuffer, sampling_rate: sampleRate },
        { chunk_length_s: 30, stride_length_s: 5 },
      );
      return { text: (output as any)?.text ?? "" };
    } catch (cause) {
      throw new OnDeviceSttError(
        `On-device transcription failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  }

  dispose(): void {
    this.model = null;
    this.loaded = false;
  }
}

export const whisperTiny = new WhisperTiny();
