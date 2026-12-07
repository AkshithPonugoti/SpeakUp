import type { PauseDetectionProvenance } from './audio-metrics';

export const SOUND_CHECK_WARMUP_MS = 1000;
export const SOUND_CHECK_SAMPLE_MS = 2000;
export const SOUND_CHECK_SAMPLE_INTERVAL_MS = 50;
export const MIN_SOUND_CHECK_SAMPLES = 20;

export function standardPauseDetection(): PauseDetectionProvenance {
  return { method: 'fixed-rms-v1', thresholdRms: 0.015 };
}

export function calibratedPauseDetection(rmsSamples: readonly number[]): PauseDetectionProvenance {
  const valid = rmsSamples.filter(value => Number.isFinite(value) && value >= 0 && value <= 1);
  if (valid.length < MIN_SOUND_CHECK_SAMPLES) return standardPauseDetection();
  valid.sort((a, b) => a - b);
  const noiseFloor = valid[Math.max(0, Math.ceil(valid.length * 0.9) - 1)];
  const threshold = Math.min(0.05, Math.max(0.008, noiseFloor * 2.5, noiseFloor + 0.003));
  return { method: 'ambient-rms-p90-2s-v1', thresholdRms: Math.round(threshold * 1000) / 1000 };
}

type TimerHandle = ReturnType<typeof setTimeout>;

export interface SoundCheckRuntime {
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createAudioContext: () => AudioContext;
  setTimeout: (callback: () => void, delayMs: number) => TimerHandle;
  clearTimeout: (handle: TimerHandle) => void;
}

export interface SoundCheckTiming {
  warmupMs: number;
  sampleMs: number;
  sampleIntervalMs: number;
}

function browserRuntime(): SoundCheckRuntime {
  const AudioContextClass = globalThis.AudioContext || (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!globalThis.navigator?.mediaDevices?.getUserMedia || !AudioContextClass) throw new Error('Sound Check is not supported in this browser.');
  return {
    getUserMedia: constraints => globalThis.navigator.mediaDevices.getUserMedia(constraints),
    createAudioContext: () => new AudioContextClass(),
    setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
    clearTimeout: handle => globalThis.clearTimeout(handle),
  };
}

function cancelledError() {
  const error = new Error('Sound Check was cancelled.');
  error.name = 'AbortError';
  return error;
}

function wait(delayMs: number, signal: AbortSignal, runtime: SoundCheckRuntime): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(cancelledError()); return; }
    let timer: TimerHandle;
    const cancel = () => {
      runtime.clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      reject(cancelledError());
    };
    const finish = () => {
      signal.removeEventListener('abort', cancel);
      resolve();
    };
    timer = runtime.setTimeout(finish, delayMs);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

export async function runAmbientSoundCheck(
  signal: AbortSignal,
  runtime: SoundCheckRuntime = browserRuntime(),
  timing: SoundCheckTiming = {
    warmupMs: SOUND_CHECK_WARMUP_MS,
    sampleMs: SOUND_CHECK_SAMPLE_MS,
    sampleIntervalMs: SOUND_CHECK_SAMPLE_INTERVAL_MS,
  },
): Promise<PauseDetectionProvenance> {
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  try {
    stream = await runtime.getUserMedia({ audio: true, video: false });
    if (signal.aborted) throw cancelledError();
    context = runtime.createAudioContext();
    source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    if (context.state === 'suspended') await context.resume();
    if (signal.aborted) throw cancelledError();

    await wait(timing.warmupMs, signal, runtime);
    const frame = new Float32Array(analyser.fftSize);
    const rmsSamples: number[] = [];
    const sampleCount = Math.max(0, Math.ceil(timing.sampleMs / Math.max(1, timing.sampleIntervalMs)));
    for (let index = 0; index < sampleCount; index++) {
      await wait(timing.sampleIntervalMs, signal, runtime);
      analyser.getFloatTimeDomainData(frame);
      let energy = 0;
      for (const value of frame) energy += value * value;
      rmsSamples.push(Math.sqrt(energy / frame.length));
    }
    return calibratedPauseDetection(rmsSamples);
  } finally {
    try { source?.disconnect(); } catch (_) {}
    stream?.getTracks().forEach(track => track.stop());
    if (context && context.state !== 'closed') await Promise.resolve(context.close()).catch(() => {});
  }
}
