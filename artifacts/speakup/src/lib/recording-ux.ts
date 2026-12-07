import { MAX_RECORDING_BYTES, MAX_RECORDING_DURATION_SECONDS } from './recording-drafts';

export type AutomaticRecordingStopReason = 'duration' | 'size';
export type RecordingSizeTone = 'normal' | 'warning' | 'destructive';
export type RecordingMimeOption = { mimeType: string; extension: string };

export const SUPPORTED_RECORDING_MIME_TYPES: RecordingMimeOption[] = [
  { mimeType: 'audio/webm;codecs=opus', extension: 'webm' },
  { mimeType: 'audio/webm', extension: 'webm' },
  { mimeType: 'audio/ogg;codecs=opus', extension: 'ogg' },
  { mimeType: 'audio/ogg', extension: 'ogg' },
  { mimeType: 'audio/mp4', extension: 'mp4' },
];

export function pickSupportedRecordingMimeType(options: {
  isTypeSupported?: (type: string) => boolean;
}): RecordingMimeOption | null {
  const { isTypeSupported } = options;
  if (typeof isTypeSupported !== 'function') return null;
  for (const option of SUPPORTED_RECORDING_MIME_TYPES) {
    try {
      if (isTypeSupported(option.mimeType)) return option;
    } catch {
      // Ignore invalid MIME probe errors and continue to the next candidate.
    }
  }
  return null;
}

export function microphoneErrorMessage(
  error: unknown,
  options: { secureContext?: boolean; hasMediaDevices?: boolean; hasMediaRecorder?: boolean } = {},
): { title: string; description: string; canRetry: boolean } {
  const secureContext = options.secureContext ?? true;
  const hasMediaDevices = options.hasMediaDevices ?? true;
  const hasMediaRecorder = options.hasMediaRecorder ?? true;

  if (!secureContext) {
    return {
      title: 'Microphone access needs a secure connection.',
      description: 'Open SpeakUp on HTTPS or localhost, then try recording again.',
      canRetry: false,
    };
  }
  if (!hasMediaDevices) {
    return {
      title: 'Microphone access is not available in this browser.',
      description: 'Use a modern browser with microphone support, or upload is not possible from this page.',
      canRetry: false,
    };
  }
  if (!hasMediaRecorder) {
    return {
      title: 'Recording is not supported in this browser.',
      description: 'Your browser does not support in-page audio recording. Try a current Chrome, Edge, Firefox, or Safari version.',
      canRetry: false,
    };
  }

  const name = error && typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name) : '';
  const message = error instanceof Error ? error.message.toLowerCase() : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /permission|denied/.test(message)) {
    return {
      title: 'Microphone permission was blocked.',
      description: 'Allow microphone access for this site in your browser settings, then press Start recording again. If the browser blocked repeated prompts, use the site permission icon near the address bar.',
      canRetry: true,
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || /not found|no device/.test(message)) {
    return {
      title: 'No microphone was found.',
      description: 'Connect a microphone, check your system input settings, then try again.',
      canRetry: true,
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || /in use|busy|not readable/.test(message)) {
    return {
      title: 'Your microphone could not be opened.',
      description: 'Another app or browser tab may be using it. Close other apps using the mic and try again.',
      canRetry: true,
    };
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return {
      title: 'The selected microphone is unavailable.',
      description: 'Choose a different microphone or use the system default, then try again.',
      canRetry: true,
    };
  }
  if (name === 'SecurityError') {
    return {
      title: 'Microphone access was blocked by the browser.',
      description: 'Check site permissions and make sure this page is opened in a secure context.',
      canRetry: true,
    };
  }
  if (name === 'AbortError') {
    return {
      title: 'Microphone setup was interrupted.',
      description: 'Try starting the recording again.',
      canRetry: true,
    };
  }
  return {
    title: 'Unable to start recording.',
    description: 'Check microphone access and try again. If the problem continues, refresh the page and your saved take will remain available when possible.',
    canRetry: true,
  };
}

export function storageErrorMessage(error: unknown): string {
  const name = error && typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name) : '';
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  if (name === 'QuotaExceededError' || /quota|storage full/.test(message)) {
    return 'This device is out of storage space for a recovery copy. Recording can continue, but leaving the page may lose this take.';
  }
  if (/unavailable|indexeddb|open browser storage/.test(message)) {
    return 'Device storage is unavailable. Recording still works, but recovery after leaving is unavailable.';
  }
  return 'Could not save a recovery copy on this device. Recording can continue, but leaving the page may lose this take.';
}

export function formatAudioInputLabel(label: string, index: number): string {
  const trimmed = label.trim();
  if (trimmed) return trimmed;
  return `Microphone ${index + 1}`;
}
export type RecordingDraftIdentity = {
  userId: string;
  clientRequestId: string;
  updatedAt: number;
};

type SessionStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const RECORDING_CONSENT_SESSION_KEY = 'speakup_recording_disclosure_v1';
export const AUTOMATIC_STOP_ACTION_LABEL = 'Discard and start over';
export const ROLLING_WPM_WINDOW_MS = 15_000;
export const ROLLING_WPM_MIN_OBSERVATION_MS = 5_000;

type RollingWpmSample = { timestampMs: number; wordCount: number };
type RollingWpmOptions = {
  windowMs?: number;
  minimumObservationMs?: number;
  sampleIntervalMs?: number;
};

export class RollingWpmTracker {
  private readonly windowMs: number;
  private readonly minimumObservationMs: number;
  private readonly sampleIntervalMs: number;
  private readonly maximumSampleCount: number;
  private samples: RollingWpmSample[] = [];
  private startedAtMs: number | undefined;
  private currentWordCount = 0;
  private hasRecognizedSpeech = false;

  constructor(options: RollingWpmOptions = {}) {
    this.windowMs = Math.max(1_000, Math.floor(options.windowMs ?? ROLLING_WPM_WINDOW_MS));
    this.minimumObservationMs = Math.min(this.windowMs, Math.max(1_000, Math.floor(options.minimumObservationMs ?? ROLLING_WPM_MIN_OBSERVATION_MS)));
    this.sampleIntervalMs = Math.min(this.windowMs, Math.max(50, Math.floor(options.sampleIntervalMs ?? 250)));
    this.maximumSampleCount = Math.ceil(this.windowMs / this.sampleIntervalMs) + 3;
  }

  reset(timestampMs?: number) {
    this.samples = [];
    this.startedAtMs = Number.isFinite(timestampMs) ? timestampMs : undefined;
    this.currentWordCount = 0;
    this.hasRecognizedSpeech = false;
    if (this.startedAtMs !== undefined) this.samples.push({ timestampMs: this.startedAtMs, wordCount: 0 });
  }

  observeTranscript(transcript: string, timestampMs: number): number | null {
    const trimmed = transcript.trim();
    return this.observeWordCount(trimmed ? trimmed.split(/\s+/).length : 0, timestampMs);
  }

  observeWordCount(wordCount: number, timestampMs: number): number | null {
    if (!Number.isFinite(timestampMs) || !Number.isFinite(wordCount)) return null;
    const time = this.monotonicTime(timestampMs);
    if (this.startedAtMs === undefined) this.startedAtMs = time;
    this.currentWordCount = Math.max(0, Math.floor(wordCount));
    if (this.currentWordCount > 0) this.hasRecognizedSpeech = true;
    this.recordSample(time);
    return this.calculate(time);
  }

  estimate(timestampMs: number): number | null {
    if (!Number.isFinite(timestampMs) || this.startedAtMs === undefined) return null;
    const time = this.monotonicTime(timestampMs);
    this.recordSample(time);
    return this.calculate(time);
  }

  get retainedSampleCount() {
    return this.samples.length;
  }

  private monotonicTime(timestampMs: number) {
    const latest = this.samples[this.samples.length - 1];
    return latest ? Math.max(latest.timestampMs, timestampMs) : timestampMs;
  }

  private recordSample(timestampMs: number) {
    const latest = this.samples[this.samples.length - 1];
    if (latest && timestampMs - latest.timestampMs < this.sampleIntervalMs) latest.wordCount = this.currentWordCount;
    else this.samples.push({ timestampMs, wordCount: this.currentWordCount });

    const cutoff = timestampMs - this.windowMs;
    const firstInsideWindow = this.samples.findIndex(sample => sample.timestampMs >= cutoff);
    if (firstInsideWindow === -1 && this.samples.length > 1) this.samples.splice(0, this.samples.length - 1);
    else if (firstInsideWindow > 1) this.samples.splice(0, firstInsideWindow - 1);
    if (this.samples.length > this.maximumSampleCount) this.samples.splice(0, this.samples.length - this.maximumSampleCount);
  }

  private wordCountAt(timestampMs: number) {
    if (this.startedAtMs !== undefined && timestampMs <= this.startedAtMs) return 0;
    let wordCount = 0;
    for (const sample of this.samples) {
      if (sample.timestampMs > timestampMs) break;
      wordCount = sample.wordCount;
    }
    return wordCount;
  }

  private calculate(timestampMs: number): number | null {
    if (this.startedAtMs === undefined || !this.hasRecognizedSpeech) return null;
    const windowStart = Math.max(this.startedAtMs, timestampMs - this.windowMs);
    const observedMs = timestampMs - windowStart;
    if (observedMs < this.minimumObservationMs) return null;
    const wordsInWindow = Math.max(0, this.currentWordCount - this.wordCountAt(windowStart));
    return Math.round(wordsInWindow * 60_000 / observedMs);
  }
}

function availableSessionStorage(storage?: SessionStorageLike | null): SessionStorageLike | null {
  if (storage !== undefined) return storage;
  try {
    return globalThis.sessionStorage;
  } catch (_) {
    return null;
  }
}

export function readRecordingSessionValue(key: string, storage?: SessionStorageLike | null): string | null {
  try {
    return availableSessionStorage(storage)?.getItem(key) ?? null;
  } catch (_) {
    return null;
  }
}

export function removeRecordingSessionValue(key: string, storage?: SessionStorageLike | null): boolean {
  try {
    const target = availableSessionStorage(storage);
    if (!target) return false;
    target.removeItem(key);
    return true;
  } catch (_) {
    return false;
  }
}

export function hasRecordingConsent(storage?: SessionStorageLike | null): boolean {
  return readRecordingSessionValue(RECORDING_CONSENT_SESSION_KEY, storage) === 'acknowledged';
}

export function rememberRecordingConsent(storage?: SessionStorageLike | null): boolean {
  try {
    const target = availableSessionStorage(storage);
    if (!target) return false;
    target.setItem(RECORDING_CONSENT_SESSION_KEY, 'acknowledged');
    return true;
  } catch (_) {
    return false;
  }
}

export function automaticRecordingStopReason(elapsedSeconds: number, recordedBytes: number): AutomaticRecordingStopReason | null {
  if (recordedBytes >= MAX_RECORDING_BYTES) return 'size';
  if (elapsedSeconds >= MAX_RECORDING_DURATION_SECONDS) return 'duration';
  return null;
}

export function automaticRecordingStopFeedback(reason: AutomaticRecordingStopReason) {
  if (reason === 'size') {
    return {
      title: 'Recording stopped at the 25 MiB size limit.',
      description: 'Your draft is saved for review. Discard it and start over if you want another take.',
    };
  }
  return {
    title: 'Recording stopped at the 10-minute duration limit.',
    description: 'Your draft is saved for review. Discard it and start over if you want another take.',
  };
}

export function formatRecordingBytes(bytes: number): string {
  const safeBytes = Math.max(0, Math.floor(Number.isFinite(bytes) ? bytes : 0));
  if (safeBytes < 1024) return `${safeBytes} ${safeBytes === 1 ? 'byte' : 'bytes'}`;
  if (safeBytes < 1024 * 1024) return `${Math.round(safeBytes / 1024)} KiB`;
  return `${Math.round(safeBytes / (1024 * 1024) * 10) / 10} MiB`;
}

export function recordingSizeProgress(recordedBytes: number, limit = MAX_RECORDING_BYTES) {
  const safeLimit = Math.max(1, Math.floor(limit));
  const bytes = Math.max(0, Math.floor(Number.isFinite(recordedBytes) ? recordedBytes : 0));
  const ratio = bytes / safeLimit;
  const tone: RecordingSizeTone = ratio >= 1 ? 'destructive' : ratio >= 0.8 ? 'warning' : 'normal';
  return {
    bytes,
    limit: safeLimit,
    percent: bytes >= safeLimit ? 100 : Math.floor(ratio * 100),
    tone,
    indicatorClassName: tone === 'destructive' ? 'bg-destructive' : tone === 'warning' ? 'bg-amber-500' : 'bg-primary',
    ariaValueMin: 0,
    ariaValueMax: safeLimit,
    ariaValueNow: Math.min(bytes, safeLimit),
    ariaValueText: `${formatRecordingBytes(bytes)} of ${formatRecordingBytes(safeLimit)}`,
  };
}

export function recordingDraftIdentity(draft: RecordingDraftIdentity): RecordingDraftIdentity {
  return {
    userId: draft.userId,
    clientRequestId: draft.clientRequestId,
    updatedAt: draft.updatedAt,
  };
}

export function canDiscardRecordingDraft(expected: RecordingDraftIdentity, current: RecordingDraftIdentity | null, currentUserId: string): boolean {
  return Boolean(
    current
    && expected.userId === currentUserId
    && current.userId === currentUserId
    && expected.clientRequestId === current.clientRequestId
    && expected.updatedAt === current.updatedAt,
  );
}
