import { useEffect, useRef, useState } from 'react';
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { observeVisualPresence, VisualPresenceAccumulator, VisualPresenceCueTracker, type VisualPresenceCue, type VisualPresenceMetrics } from '@/lib/visual-presence';

const MEDIAPIPE_WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm';
const FACE_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const SAMPLE_INTERVAL_MS = 100;

export type VisualPresenceStatus = 'off' | 'loading' | 'analyzing' | 'unavailable';

export function useVisualPresence() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | undefined>(undefined);
  const taskRef = useRef<FaceLandmarker | undefined>(undefined);
  const animationRef = useRef<number | undefined>(undefined);
  const generationRef = useRef(0);
  const startPromiseRef = useRef<Promise<boolean> | undefined>(undefined);
  const accumulatorRef = useRef(new VisualPresenceAccumulator());
  const cueTrackerRef = useRef(new VisualPresenceCueTracker());
  const cueRef = useRef<VisualPresenceCue>(null);
  const mountedRef = useRef(true);
  const [status, setStatus] = useState<VisualPresenceStatus>('off');
  const [error, setError] = useState('');
  const [metrics, setMetrics] = useState<VisualPresenceMetrics | undefined>(undefined);
  const [cue, setCue] = useState<VisualPresenceCue>(null);

  const release = (nextStatus?: VisualPresenceStatus) => {
    generationRef.current++;
    startPromiseRef.current = undefined;
    if (animationRef.current !== undefined) cancelAnimationFrame(animationRef.current);
    animationRef.current = undefined;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = undefined;
    taskRef.current?.close();
    taskRef.current = undefined;
    accumulatorRef.current.pause();
    cueTrackerRef.current.reset();
    if (cueRef.current !== null) {
      cueRef.current = null;
      if (mountedRef.current) setCue(null);
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    if (nextStatus && mountedRef.current) setStatus(nextStatus);
  };

  const reset = () => {
    release('off');
    accumulatorRef.current = new VisualPresenceAccumulator();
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
    if (taskRef.current && streamRef.current) return Promise.resolve(true);
    if (resetSamples) reset();
    else release();
    const generation = ++generationRef.current;
    if (mountedRef.current) {
      setStatus('loading');
      setError('');
    }

    const pending = (async () => {
      let stream: MediaStream | undefined;
      let task: FaceLandmarker | undefined;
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

        const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
        const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
        if (generation !== generationRef.current) return false;
        const options = {
          baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate: 'GPU' as const },
          runningMode: 'VIDEO' as const,
          numFaces: 1,
          minFaceDetectionConfidence: 0.5,
          minFacePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
          outputFaceBlendshapes: false,
          outputFacialTransformationMatrixes: false,
        };
        try {
          task = await FaceLandmarker.createFromOptions(fileset, options);
        } catch {
          task = await FaceLandmarker.createFromOptions(fileset, { ...options, baseOptions: { modelAssetPath: FACE_MODEL_URL } });
        }
        if (generation !== generationRef.current || !mountedRef.current) {
          task.close();
          return false;
        }
        taskRef.current = task;
        if (mountedRef.current) setStatus('analyzing');
        let lastSample = -Infinity;
        let samplesSinceUpdate = 0;
        const analyzeFrame = (timestamp: number) => {
          if (generation !== generationRef.current || !taskRef.current || !streamRef.current) return;
          animationRef.current = requestAnimationFrame(analyzeFrame);
          if (timestamp - lastSample < SAMPLE_INTERVAL_MS || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
          lastSample = timestamp;
          try {
            const result = taskRef.current.detectForVideo(video, timestamp);
            const observation = observeVisualPresence(result.faceLandmarks[0]);
            accumulatorRef.current.add(observation, timestamp);
            const nextCue = cueTrackerRef.current.update(observation, timestamp);
            if (nextCue !== cueRef.current) {
              cueRef.current = nextCue;
              if (mountedRef.current) setCue(nextCue);
            }
            if (++samplesSinceUpdate >= 10) {
              samplesSinceUpdate = 0;
              if (mountedRef.current) setMetrics(accumulatorRef.current.snapshot());
            }
          } catch {
            release('unavailable');
            if (mountedRef.current) setError('Local camera estimates stopped. Audio recording is still active.');
          }
        };
        animationRef.current = requestAnimationFrame(analyzeFrame);
        return true;
      } catch (cause) {
        if (generation !== generationRef.current) {
          task?.close();
          stream?.getTracks().forEach(track => track.stop());
          return false;
        }
        release('unavailable');
        if (mountedRef.current) setError(cause instanceof Error && /not supported/i.test(cause.message)
          ? cause.message
          : 'Camera estimates are unavailable. Audio recording can continue normally.');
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
