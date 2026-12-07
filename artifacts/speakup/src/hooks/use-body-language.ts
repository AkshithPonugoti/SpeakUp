import { useCallback, useEffect, useRef, useState } from 'react';
import type { HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';
import {
  BodyLanguageAccumulator,
  BodyLanguageCueTracker,
  observeBodyLanguage,
  type BodyLanguageCue,
  type BodyLanguageMetrics,
  type BodyLanguageObservation,
  type BodyLandmark,
} from '@/lib/body-language';

const MEDIAPIPE_WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm';
const POSE_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task';
const HAND_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const SAMPLE_INTERVAL_MS = 100;

export type BodyLanguageStatus = 'off' | 'loading' | 'analyzing' | 'unavailable';

export function useBodyLanguage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | undefined>(undefined);
  const poseTaskRef = useRef<PoseLandmarker | undefined>(undefined);
  const handTaskRef = useRef<HandLandmarker | undefined>(undefined);
  const animationRef = useRef<number | undefined>(undefined);
  const generationRef = useRef(0);
  const startPromiseRef = useRef<Promise<boolean> | undefined>(undefined);
  const accumulatorRef = useRef(new BodyLanguageAccumulator());
  const cueTrackerRef = useRef(new BodyLanguageCueTracker());
  const cueRef = useRef<BodyLanguageCue>({ kind: null, message: '' });
  const mountedRef = useRef(true);
  const [status, setStatus] = useState<BodyLanguageStatus>('off');
  const [error, setError] = useState('');
  const [metrics, setMetrics] = useState<BodyLanguageMetrics | undefined>(undefined);
  const [cue, setCue] = useState<BodyLanguageCue>({ kind: null, message: '' });

  const release = (nextStatus?: BodyLanguageStatus) => {
    generationRef.current++;
    startPromiseRef.current = undefined;
    if (animationRef.current !== undefined) cancelAnimationFrame(animationRef.current);
    animationRef.current = undefined;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = undefined;
    poseTaskRef.current?.close();
    poseTaskRef.current = undefined;
    handTaskRef.current?.close();
    handTaskRef.current = undefined;
    accumulatorRef.current.pause();
    cueTrackerRef.current.reset();
    if (cueRef.current.kind !== null) {
      cueRef.current = { kind: null, message: '' };
      if (mountedRef.current) setCue({ kind: null, message: '' });
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    if (nextStatus && mountedRef.current) setStatus(nextStatus);
  };

  const reset = () => {
    release('off');
    accumulatorRef.current = new BodyLanguageAccumulator();
    if (mountedRef.current) {
      setMetrics(undefined);
      setError('');
    }
  };

  const stop = () => {
    release('off');
    const snapshot = accumulatorRef.current.snapshot();
    if (mountedRef.current) setMetrics(snapshot);
    return snapshot;
  };

  const start = (resetSamples = false): Promise<boolean> => {
    if (startPromiseRef.current) return startPromiseRef.current;
    if (poseTaskRef.current && handTaskRef.current && streamRef.current) return Promise.resolve(true);
    if (resetSamples) reset();
    else release();
    const generation = ++generationRef.current;
    if (mountedRef.current) {
      setStatus('loading');
      setError('');
    }

    const pending = (async () => {
      let stream: MediaStream | undefined;
      let poseTask: PoseLandmarker | undefined;
      let handTask: HandLandmarker | undefined;
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access is not supported in this browser.');
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        });
        if (generation !== generationRef.current || !mountedRef.current) {
          stream.getTracks().forEach(track => track.stop());
          return false;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) throw new Error('Camera preview is unavailable.');
        video.srcObject = stream;
        await video.play();

        const { PoseLandmarker, HandLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
        const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
        if (generation !== generationRef.current) return false;

        const poseOptions = {
          baseOptions: { modelAssetPath: POSE_MODEL_URL, delegate: 'GPU' as const },
          runningMode: 'VIDEO' as const,
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        };
        const handOptions = {
          baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate: 'GPU' as const },
          runningMode: 'VIDEO' as const,
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        };

        try {
          poseTask = await PoseLandmarker.createFromOptions(fileset, poseOptions);
        } catch {
          poseTask = await PoseLandmarker.createFromOptions(fileset, { ...poseOptions, baseOptions: { modelAssetPath: POSE_MODEL_URL } });
        }
        try {
          handTask = await HandLandmarker.createFromOptions(fileset, handOptions);
        } catch {
          handTask = await HandLandmarker.createFromOptions(fileset, { ...handOptions, baseOptions: { modelAssetPath: HAND_MODEL_URL } });
        }
        if (generation !== generationRef.current || !mountedRef.current) {
          poseTask.close();
          handTask.close();
          return false;
        }
        poseTaskRef.current = poseTask;
        handTaskRef.current = handTask;
        if (mountedRef.current) setStatus('analyzing');

        let lastSample = -Infinity;
        let samplesSinceUpdate = 0;
        const analyzeFrame = (timestamp: number) => {
          if (generation !== generationRef.current || !poseTaskRef.current || !handTaskRef.current || !streamRef.current) return;
          animationRef.current = requestAnimationFrame(analyzeFrame);
          if (timestamp - lastSample < SAMPLE_INTERVAL_MS || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
          lastSample = timestamp;
          try {
            const poseResult = poseTaskRef.current.detectForVideo(video, timestamp);
            const handResult = handTaskRef.current.detectForVideo(video, timestamp);
            const poseLandmarks = poseResult.landmarks[0];
            let leftHand: BodyLandmark[] | undefined;
            let rightHand: BodyLandmark[] | undefined;
            handResult.landmarks.forEach((hand, idx) => {
              const handLabel = handResult.handedness?.[idx]?.[0]?.categoryName;
              if (handLabel === 'Left') leftHand = hand;
              else if (handLabel === 'Right') rightHand = hand;
            });

            const observation = observeBodyLanguage(
              poseLandmarks,
              leftHand,
              rightHand,
            );
            accumulatorRef.current.add(observation);
            const nextCue = cueTrackerRef.current.update(observation);
            if (nextCue.kind !== cueRef.current.kind || nextCue.message !== cueRef.current.message) {
              cueRef.current = nextCue;
              if (mountedRef.current) setCue(nextCue);
            }
            if (++samplesSinceUpdate >= 10) {
              samplesSinceUpdate = 0;
              if (mountedRef.current) setMetrics(accumulatorRef.current.snapshot());
            }
          } catch {
            release('unavailable');
            if (mountedRef.current) setError('Local body language estimates stopped. Audio recording is still active.');
          }
        };
        animationRef.current = requestAnimationFrame(analyzeFrame);
        return true;
      } catch (cause) {
        if (generation !== generationRef.current) {
          poseTask?.close();
          handTask?.close();
          stream?.getTracks().forEach(track => track.stop());
          return false;
        }
        release('unavailable');
        if (mountedRef.current) setError(cause instanceof Error && /not supported/i.test(cause.message)
          ? cause.message
          : 'Body language estimates are unavailable. Audio recording can continue normally.');
        return false;
      }
    })();
    startPromiseRef.current = pending;
    void pending.finally(() => {
      if (startPromiseRef.current === pending) startPromiseRef.current = undefined;
    });
    return pending;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      release();
    };
  }, []);

  return { videoRef, status, error, metrics, cue, start, stop, reset };
}
