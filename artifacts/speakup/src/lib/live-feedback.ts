export type LiveCue = {
  kind: "filler" | "pacing" | "energy";
  word?: string;
  wpm?: number;
  level?: "low" | "target" | "high";
  volume?: number;
  message: string;
};

export type LiveFeedbackConfig = {
  fillerWords?: string[];
  slowWpmThreshold: number;
  fastWpmThreshold: number;
  lowVolumeThreshold: number;
  cueIntervalMs: number;
};

export const DEFAULT_FILLER_WORDS = [
  "um", "uh", "like", "basically", "actually", "you know", "i mean",
  "sort of", "kind of", "right", "okay", "so", "just",
];

export const DEFAULT_LIVE_FEEDBACK_CONFIG: LiveFeedbackConfig = {
  fillerWords: DEFAULT_FILLER_WORDS,
  slowWpmThreshold: 110,
  fastWpmThreshold: 165,
  lowVolumeThreshold: 0.02,
  cueIntervalMs: 3000,
};

const FILLER_FLASH_COOLDOWN_MS = 2000;
const PACING_COOLDOWN_MS = 5000;
const ENERGY_COOLDOWN_MS = 4000;

function round(value: number, digits = 1): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

export class LiveFeedbackEngine {
  private config: LiveFeedbackConfig;
  private onCue: (cue: LiveCue) => void;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private raf: number | null = null;
  private recognition: any | null = null;
  private stream: MediaStream | null = null;
  private running = false;

  private lastFillerCue = 0;
  private lastPacingCue = 0;
  private lastEnergyCue = 0;
  private lastWpmUpdate = 0;

  private transcriptBuffer = "";
  private wordStartTimes: { word: string; time: number }[] = [];
  private fillerCount = 0;
  private totalWords = 0;

  constructor(
    onCue: (cue: LiveCue) => void,
    config: Partial<LiveFeedbackConfig> = {},
  ) {
    this.onCue = onCue;
    this.config = { ...DEFAULT_LIVE_FEEDBACK_CONFIG, ...config };
  }

  async start(stream: MediaStream): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.stream = stream;

    const AudioContextClass =
      window.AudioContext || (window as any).webkitAudioContext;
    if (AudioContextClass) {
      try {
        this.audioCtx = new AudioContextClass();
        if (this.audioCtx.state === "suspended") {
          await this.audioCtx.resume();
        }
        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 256;
        this.source = this.audioCtx.createMediaStreamSource(stream);
        this.source.connect(this.analyser);
        this.loop();
      } catch {
        this.audioCtx = null;
        this.analyser = null;
        this.source = null;
      }
    }

    this.initSpeechRecognition();
  }

  stop(): void {
    this.running = false;
    if (this.raf !== null) {
      cancelAnimationFrame(this.raf);
      this.raf = null;
    }
    if (this.audioCtx && this.audioCtx.state !== "closed") {
      void this.audioCtx.close().catch(() => {});
    }
    this.source?.disconnect();
    this.source = null;
    this.analyser = null;
    this.audioCtx = null;
    if (this.recognition) {
      try { this.recognition.stop(); } catch {}
      this.recognition.onresult = null;
      this.recognition.onend = null;
      this.recognition.onerror = null;
      this.recognition = null;
    }
    this.stream = null;
  }

  private loop(): void {
    if (!this.running) return;
    this.raf = requestAnimationFrame(() => this.loop());
    if (!this.analyser) return;
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(data);
    let sum = 0;
    for (const v of data) sum += v;
    const rms = Math.sqrt(sum / data.length) / 255;
    this.checkEnergy(rms);
  }

  private checkEnergy(volume: number): void {
    const now = Date.now();
    if (now - this.lastEnergyCue < ENERGY_COOLDOWN_MS) return;
    if (volume < this.config.lowVolumeThreshold) {
      this.lastEnergyCue = now;
      this.onCue({
        kind: "energy",
        volume,
        level: "low",
        message: "Speak up a little — your volume is dropping.",
      });
    } else if (now - this.lastEnergyCue < ENERGY_COOLDOWN_MS * 2) {
      this.lastEnergyCue = now;
      this.onCue({
        kind: "energy",
        volume,
        level: "target",
        message: "Good volume level.",
      });
    }
  }

  private initSpeechRecognition(): void {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) return;
    try {
      const rec = new SpeechRecognition();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";

      let lastInterim = "";
      rec.onresult = (event: any) => {
        let interim = "";
        let finalText = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalText += transcript + " ";
          } else {
            interim += transcript;
          }
        }
        this.transcriptBuffer += finalText;
        lastInterim = interim;
        this.processTranscript(this.transcriptBuffer + " " + interim);
      };
      rec.onend = () => {
        if (this.running) {
          try { rec.start(); } catch {}
        }
      };
      rec.onerror = () => {};
      this.recognition = rec;
      void rec.start().catch(() => {});
    } catch {}
  }

  private processTranscript(text: string): void {
    const now = Date.now();
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return;

    const fillerWords = new Set((this.config.fillerWords ?? DEFAULT_FILLER_WORDS).map(w => w.toLowerCase()));
    let newFillers = 0;
    for (const w of words) {
      const clean = w.toLowerCase().replace(/[.,!?;:"'()\[\]]/g, "");
      if (fillerWords.has(clean)) newFillers++;
    }
    this.fillerCount += newFillers;
    this.totalWords = words.length;

    if (newFillers > 0 && now - this.lastFillerCue >= FILLER_FLASH_COOLDOWN_MS) {
      this.lastFillerCue = now;
      const lastWord = words[words.length - 1].toLowerCase().replace(/[.,!?;:"'()\[\]]/g, "");
      this.onCue({
        kind: "filler",
        word: lastWord,
        message: `Filler word detected: "${lastWord}".`,
      });
    }

    if (now - this.lastWpmUpdate >= 1000) {
      this.lastWpmUpdate = now;
      const elapsedSec = Math.max(1, (now - (this as any).sessionStartTime) / 1000);
      const wpm = Math.round((this.totalWords / elapsedSec) * 60);
      if (wpm > 0 && now - this.lastPacingCue >= PACING_COOLDOWN_MS) {
        let level: "low" | "target" | "high";
        if (wpm < this.config.slowWpmThreshold) level = "low";
        else if (wpm > this.config.fastWpmThreshold) level = "high";
        else level = "target";
        this.lastPacingCue = now;
        this.onCue({
          kind: "pacing",
          wpm,
          level,
          message: this.pacingMessage(wpm, level),
        });
      }
    }
  }

  private pacingMessage(wpm: number, level: "low" | "target" | "high"): string {
    if (level === "low") return `Pacing is slow (~${wpm} wpm). Try to pick it up.`;
    if (level === "high") return `Pacing is fast (~${wpm} wpm). Slow down a bit.`;
    return `Good pacing (~${wpm} wpm).`;
  }

  startSession(): void {
    this.sessionStartTime = Date.now();
  }

  private get sessionStartTime(): number {
    return (this as any)._sessionStart ?? Date.now();
  }

  private set sessionStartTime(v: number) {
    (this as any)._sessionStart = v;
  }

  getStats() {
    return {
      fillerCount: this.fillerCount,
      totalWords: this.totalWords,
    };
  }
}
