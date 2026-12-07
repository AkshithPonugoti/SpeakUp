export const VISUAL_PRESENCE_METHOD = 'mediapipe-face-landmarker-v1' as const;

export interface VisualPresenceMetrics {
  method: typeof VISUAL_PRESENCE_METHOD;
  sampleCount: number;
  faceSampleCount: number;
  gazeSampleCount: number;
  stabilitySampleCount: number;
  analyzedDurationSeconds: number;
  facePresencePercent: number;
  estimatedCameraGazePercent: number;
  estimatedFramingPercent: number;
  estimatedHeadStabilityPercent: number;
}

export type VisualLandmark = { x: number; y: number; z?: number };
export type VisualPresenceObservation = {
  facePresent: boolean;
  gazeEligible: boolean;
  estimatedCameraGaze: boolean;
  estimatedGoodFraming: boolean;
  faceCenter?: { x: number; y: number; width: number };
};

export type VisualPresenceCue = 'recenter' | 'look-toward-lens' | null;
export const VISUAL_PRESENCE_CUE_DELAY_MS = 5_000;

export class VisualPresenceCueTracker {
  private recenterStartedAt: number | undefined;
  private gazeAwayStartedAt: number | undefined;
  private previousTimestamp: number | undefined;

  constructor(
    private readonly delayMs = VISUAL_PRESENCE_CUE_DELAY_MS,
    private readonly maximumSampleGapMs = 1_000,
  ) {}

  update(observation: VisualPresenceObservation, timestampMs: number): VisualPresenceCue {
    if (!Number.isFinite(timestampMs)) {
      this.reset();
      return null;
    }
    if (this.previousTimestamp !== undefined && (timestampMs < this.previousTimestamp || timestampMs - this.previousTimestamp > this.maximumSampleGapMs)) {
      this.recenterStartedAt = undefined;
      this.gazeAwayStartedAt = undefined;
    }
    this.previousTimestamp = timestampMs;

    if (!observation.facePresent || !observation.estimatedGoodFraming) {
      this.gazeAwayStartedAt = undefined;
      this.recenterStartedAt ??= timestampMs;
      return timestampMs - this.recenterStartedAt >= this.delayMs ? 'recenter' : null;
    }

    this.recenterStartedAt = undefined;
    if (observation.gazeEligible && !observation.estimatedCameraGaze) {
      this.gazeAwayStartedAt ??= timestampMs;
      return timestampMs - this.gazeAwayStartedAt >= this.delayMs ? 'look-toward-lens' : null;
    }

    this.gazeAwayStartedAt = undefined;
    return null;
  }

  reset() {
    this.recenterStartedAt = undefined;
    this.gazeAwayStartedAt = undefined;
    this.previousTimestamp = undefined;
  }
}

const round = (value: number) => Math.round(value * 100) / 100;
const percent = (hits: number, total: number) => total ? round(Math.min(100, Math.max(0, hits / total * 100))) : 0;
const distance = (left: VisualLandmark, right: VisualLandmark) => Math.hypot(left.x - right.x, left.y - right.y);

export function observeVisualPresence(landmarks?: VisualLandmark[]): VisualPresenceObservation {
  if (!landmarks?.length || landmarks.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
    return { facePresent: false, gazeEligible: false, estimatedCameraGaze: false, estimatedGoodFraming: false };
  }
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const point of landmarks) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  const width = maxX - minX;
  const height = maxY - minY;
  if (width <= 0 || height <= 0) return { facePresent: false, gazeEligible: false, estimatedCameraGaze: false, estimatedGoodFraming: false };
  const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, width };
  const estimatedGoodFraming = width >= 0.18 && width <= 0.7 && height >= 0.22 && height <= 0.85 && center.x >= 0.22 && center.x <= 0.78 && center.y >= 0.25 && center.y <= 0.68;

  const indices = [1, 33, 133, 263, 362, 468, 473];
  const gazeEligible = landmarks.length > Math.max(...indices) && indices.every(index => landmarks[index]);
  if (!gazeEligible) return { facePresent: true, gazeEligible: false, estimatedCameraGaze: false, estimatedGoodFraming, faceCenter: center };
  const leftEyeWidth = distance(landmarks[33], landmarks[133]);
  const rightEyeWidth = distance(landmarks[362], landmarks[263]);
  const leftEyeMidpoint = { x: (landmarks[33].x + landmarks[133].x) / 2, y: (landmarks[33].y + landmarks[133].y) / 2 };
  const rightEyeMidpoint = { x: (landmarks[362].x + landmarks[263].x) / 2, y: (landmarks[362].y + landmarks[263].y) / 2 };
  const eyeDistance = distance(leftEyeMidpoint, rightEyeMidpoint);
  const irisCentered = leftEyeWidth > 0 && rightEyeWidth > 0 &&
    distance(landmarks[468], leftEyeMidpoint) / leftEyeWidth <= 0.22 &&
    distance(landmarks[473], rightEyeMidpoint) / rightEyeWidth <= 0.22;
  const eyesMidX = (leftEyeMidpoint.x + rightEyeMidpoint.x) / 2;
  const headFacingCamera = eyeDistance > 0 && Math.abs(landmarks[1].x - eyesMidX) / eyeDistance <= 0.22;
  return {
    facePresent: true,
    gazeEligible: true,
    estimatedCameraGaze: irisCentered && headFacingCamera,
    estimatedGoodFraming,
    faceCenter: center,
  };
}

export class VisualPresenceAccumulator {
  private sampleCount = 0;
  private faceSampleCount = 0;
  private gazeSampleCount = 0;
  private gazeHits = 0;
  private framingHits = 0;
  private stabilitySampleCount = 0;
  private stabilityTotal = 0;
  private analyzedDurationSeconds = 0;
  private previousTimestamp: number | undefined;
  private previousFace: VisualPresenceObservation['faceCenter'];

  add(observation: VisualPresenceObservation, timestampMs: number) {
    if (!Number.isFinite(timestampMs) || this.sampleCount >= 18000) return;
    if (this.previousTimestamp === undefined) this.analyzedDurationSeconds += 0.1;
    else this.analyzedDurationSeconds += Math.max(0, Math.min(0.25, (timestampMs - this.previousTimestamp) / 1000));
    this.previousTimestamp = timestampMs;
    this.sampleCount++;
    if (!observation.facePresent || !observation.faceCenter) {
      this.previousFace = undefined;
      return;
    }
    this.faceSampleCount++;
    if (observation.estimatedGoodFraming) this.framingHits++;
    if (observation.gazeEligible) {
      this.gazeSampleCount++;
      if (observation.estimatedCameraGaze) this.gazeHits++;
    }
    if (this.previousFace) {
      const scale = Math.max(0.05, (this.previousFace.width + observation.faceCenter.width) / 2);
      const movement = Math.hypot(observation.faceCenter.x - this.previousFace.x, observation.faceCenter.y - this.previousFace.y) / scale;
      this.stabilityTotal += Math.max(0, 1 - movement / 0.1);
      this.stabilitySampleCount++;
    }
    this.previousFace = observation.faceCenter;
  }

  pause() {
    this.previousTimestamp = undefined;
    this.previousFace = undefined;
  }

  snapshot(): VisualPresenceMetrics | undefined {
    if (!this.sampleCount) return undefined;
    return {
      method: VISUAL_PRESENCE_METHOD,
      sampleCount: this.sampleCount,
      faceSampleCount: this.faceSampleCount,
      gazeSampleCount: this.gazeSampleCount,
      stabilitySampleCount: this.stabilitySampleCount,
      analyzedDurationSeconds: round(Math.min(1800, this.analyzedDurationSeconds)),
      facePresencePercent: percent(this.faceSampleCount, this.sampleCount),
      estimatedCameraGazePercent: percent(this.gazeHits, this.gazeSampleCount),
      estimatedFramingPercent: percent(this.framingHits, this.faceSampleCount),
      estimatedHeadStabilityPercent: percent(this.stabilityTotal, this.stabilitySampleCount),
    };
  }
}
