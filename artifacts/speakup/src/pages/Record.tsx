import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '@workspace/auth-web';
import { analyzeRecording, createRecordingDraftStore, createRequestId, MAX_RECORDING_DURATION_SECONDS, practiceMode, recordingElapsedSeconds, recordingExceedsUploadLimit, type StoredRecordingDraft, type UploadProgress } from '@/lib/recording-drafts';
import { useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { measureAudio, type DeliveryMetrics, type PauseDetectionProvenance } from '@/lib/audio-metrics';
import { runAmbientSoundCheck, standardPauseDetection } from '@/lib/sound-check';
import { VisualPresenceCamera } from '@/components/VisualPresenceCamera';
import { useVisualPresence } from '@/hooks/use-visual-presence';
import { BodyLanguageCamera } from '@/components/BodyLanguageCamera';
import { useBodyLanguage } from '@/hooks/use-body-language';
import type { BodyLanguageMetrics } from '@/lib/body-language';
import { LiveCoachingHUD } from '@/components/LiveCoachingHUD';
import type { VisualPresenceMetrics } from '@/lib/visual-presence';
import { AUTOMATIC_STOP_ACTION_LABEL, RollingWpmTracker, automaticRecordingStopFeedback, automaticRecordingStopReason, canDiscardRecordingDraft, formatAudioInputLabel, hasRecordingConsent, microphoneErrorMessage, pickSupportedRecordingMimeType, readRecordingSessionValue, recordingDraftIdentity, recordingSizeProgress, rememberRecordingConsent, removeRecordingSessionValue, storageErrorMessage, type RecordingDraftIdentity } from '@/lib/recording-ux';
import { Mic, Square, Loader2, AlertCircle, Check, ArrowRight, RotateCcw, Target, Lightbulb, AudioLines } from 'lucide-react';
import { toast } from 'sonner';
import { motion } from 'framer-motion';

const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
type RecordingDraft = StoredRecordingDraft & { url: string };
const formatTime = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${Math.floor(seconds % 60).toString().padStart(2, '0')}`;
const maxRecordingMinutes = MAX_RECORDING_DURATION_SECONDS / 60;
const recordingTooLargeMessage = 'This take is over the 25 MiB upload limit. Choose Record again to discard it and make a shorter take.';
type PacingBand = { label: 'Too slow' | 'Near target' | 'Target pace' | 'Too fast'; className: string };
const pacingBand = (wpm: number): PacingBand => wpm < 110
  ? { label: 'Too slow', className: 'text-amber-700 dark:text-amber-300' }
  : wpm < 120
    ? { label: 'Near target', className: 'text-muted-foreground' }
    : wpm <= 150
      ? { label: 'Target pace', className: 'text-emerald-700 dark:text-emerald-300' }
      : wpm <= 165
        ? { label: 'Near target', className: 'text-muted-foreground' }
        : { label: 'Too fast', className: 'text-red-700 dark:text-red-300' };

export default function RecordPage() {
  const [, setLocation] = useLocation();
  const [topic, setTopic] = useState<any>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [duration, setDuration] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [countdown, setCountdown] = useState(30);
  const [isPreparing, setIsPreparing] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [draft, setDraft] = useState<RecordingDraft | null>(null);
  const [deliveryMetrics, setDeliveryMetrics] = useState<DeliveryMetrics | null>(null);
  const [analysisError, setAnalysisError] = useState('');
  const [goal, setGoal] = useState('Clear opening, one example, strong conclusion');
  const [recordedBytes, setRecordedBytes] = useState(0);
  const [consentAcknowledged, setConsentAcknowledged] = useState(() => hasRecordingConsent());
  const [consentDialogOpen, setConsentDialogOpen] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [bodyLanguageEnabled, setBodyLanguageEnabled] = useState(false);
  const [speechRecognitionStatus, setSpeechRecognitionStatus] = useState<'unavailable' | 'waiting' | 'listening'>(SpeechRecognition ? 'waiting' : 'unavailable');
  const [rollingWpm, setRollingWpm] = useState<number | null>(null);
  const [soundCheckOpen, setSoundCheckOpen] = useState(false);
  const [soundCheckStatus, setSoundCheckStatus] = useState<'idle' | 'running' | 'complete' | 'failed'>('idle');
  const [soundCheckError, setSoundCheckError] = useState('');
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedInputId, setSelectedInputId] = useState('');
  const [deviceError, setDeviceError] = useState('');
  const [micPermission, setMicPermission] = useState<'unknown' | 'granted' | 'denied' | 'prompt' | 'unsupported'>('unknown');

  const { user } = useAuth();
  const visualPresence = useVisualPresence();
  const bodyLanguage = useBodyLanguage();
  const userId = user?.id ? String(user.id) : '';
  const [recovery, setRecovery] = useState<StoredRecordingDraft | null>(null);
  const [loadingRecovery, setLoadingRecovery] = useState(true);
  const [storageStatus, setStorageStatus] = useState('');
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const storeRef = useRef<ReturnType<typeof createRecordingDraftStore> | null>(null);
  const takeRef = useRef<StoredRecordingDraft | null>(null);
  const topicSelectionRef = useRef(false);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const ownerRef = useRef(userId);
  ownerRef.current = userId;
  const saveVersionRef = useRef(0);
  const lastCheckpointRef = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bodyLanguageVideoRef = useRef<HTMLVideoElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const rafRef = useRef<number | undefined>(undefined);
  const streamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<any>(null);
  const rollingWpmRef = useRef(new RollingWpmTracker());
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordedBytesRef = useRef(0);
  const durationTimerRef = useRef<number | undefined>(undefined);
  const prepTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const isRecordingRef = useRef(false);
  const durationRef = useRef(0);
  const transcriptRef = useRef('');
  const mountedRef = useRef(true);
  const isProcessingRef = useRef(false);
  const stoppingRef = useRef(false);
  const draftRef = useRef<RecordingDraft | null>(null);
  const readerRef = useRef<FileReader | null>(null);
  const decodeCtxRef = useRef<AudioContext | null>(null);
  const recordingStartedAtRef = useRef<number | null>(null);
  const automaticStopRef = useRef<'duration' | 'size' | null>(null);
  const visualMetricsRef = useRef<VisualPresenceMetrics | undefined>(undefined);
  const bodyLanguageMetricsRef = useRef<BodyLanguageMetrics | undefined>(undefined);
  const pauseDetectionRef = useRef<PauseDetectionProvenance>(standardPauseDetection());
  const soundCheckAbortRef = useRef<AbortController | null>(null);
  const soundCheckAttemptRef = useRef(0);

  const cancelSoundCheckAttempt = () => {
    soundCheckAttemptRef.current++;
    const controller = soundCheckAbortRef.current;
    soundCheckAbortRef.current = null;
    controller?.abort();
  };

  const skipSoundCheck = () => {
    cancelSoundCheckAttempt();
    pauseDetectionRef.current = standardPauseDetection();
    setSoundCheckStatus('idle');
    setSoundCheckError('');
    setSoundCheckOpen(false);
  };

  const acceptSoundCheck = () => {
    cancelSoundCheckAttempt();
    setSoundCheckOpen(false);
  };

  const startSoundCheck = async () => {
    cancelSoundCheckAttempt();
    const attempt = ++soundCheckAttemptRef.current;
    const owner = ownerRef.current;
    const controller = new AbortController();
    soundCheckAbortRef.current = controller;
    pauseDetectionRef.current = standardPauseDetection();
    setSoundCheckStatus('running');
    setSoundCheckError('');
    try {
      const result = await runAmbientSoundCheck(controller.signal);
      if (controller.signal.aborted || soundCheckAttemptRef.current !== attempt || ownerRef.current !== owner || !mountedRef.current) return;
      pauseDetectionRef.current = { ...result };
      setSoundCheckStatus('complete');
    } catch (error) {
      if (controller.signal.aborted || soundCheckAttemptRef.current !== attempt || ownerRef.current !== owner || !mountedRef.current) return;
      pauseDetectionRef.current = standardPauseDetection();
      setSoundCheckStatus('failed');
      setSoundCheckError(error instanceof Error && /not supported/i.test(error.message)
        ? 'Sound Check is not supported here. Skip it to record with the standard local setting.'
        : 'Sound Check could not access or sample your microphone. You can retry or skip; recording still works with the standard local setting.');
    } finally {
      if (soundCheckAttemptRef.current === attempt) soundCheckAbortRef.current = null;
    }
  };

  const releaseMicrophone = () => {
    clearInterval(durationTimerRef.current);
    if (recognitionRef.current) {
      recognitionRef.current.onend = null;
      recognitionRef.current.onresult = null;
      recognitionRef.current.onerror = null;
      try { recognitionRef.current.abort(); } catch (_) {}
      recognitionRef.current = null;
    }
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (rafRef.current !== undefined) cancelAnimationFrame(rafRef.current);
    rafRef.current = undefined;
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') void Promise.resolve(audioCtxRef.current.close()).catch(() => {});
    audioCtxRef.current = null;
    analyserRef.current = null;
    sourceRef.current = null;
    rollingWpmRef.current.reset();
    if (mountedRef.current) setRollingWpm(null);
  };

  const persistTake = (take: StoredRecordingDraft) => {
    const version = ++saveVersionRef.current;
    const store = storeRef.current;
    if (!store || take.userId !== userId) return;
    setStorageStatus('Saving your take on this device�?�');
    void store.save(take).then(() => {
      if (mountedRef.current && saveVersionRef.current === version) setStorageStatus(take.complete ? 'Take saved on this device. You can return and retry.' : 'Recovery copy saved on this device.');
    }).catch((error) => {
      if (mountedRef.current && saveVersionRef.current === version) setStorageStatus(storageErrorMessage(error));
    });
  };

  const discardDraft = (expected?: RecordingDraftIdentity) => {
    const current = draftRef.current;
    if (expected && !canDiscardRecordingDraft(expected, current, ownerRef.current)) return false;
    const ownedTake = current || takeRef.current || recovery;
    if (!expected && ownedTake && ownedTake.userId !== ownerRef.current) return false;
    ++saveVersionRef.current;
    takeRef.current = null;
    setRecovery(null);
    setStorageStatus('');
    const store = storeRef.current;
    if (store) void store.delete().catch(() => {
      if (mountedRef.current) setStorageStatus('Could not remove the saved copy. Retry discard before leaving this device.');
    });
    if (draftRef.current?.url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(draftRef.current.url);
    draftRef.current = null;
    setDraft(null);
    setDeliveryMetrics(null);
    setAnalysisError('');
    visualMetricsRef.current = undefined;
    visualPresence.reset();
    return true;
  };

  const confirmDiscard = (expected?: RecordingDraftIdentity) => {
    const prompt = 'Discard this take? The audio and transcript preview on this device will be removed.';
    if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(prompt)) return false;
    return discardAndStartOver(expected);
  };

  const discardAndStartOver = (expected?: RecordingDraftIdentity) => {
    if (isProcessingRef.current || stoppingRef.current || !discardDraft(expected)) return false;
    durationRef.current = 0;
    transcriptRef.current = '';
    recordedBytesRef.current = 0;
    automaticStopRef.current = null;
    setDuration(0);
    setTranscript('');
    setRecordedBytes(0);
    rollingWpmRef.current.reset();
    setRollingWpm(null);
    setCountdown(0);
    setIsPreparing(false);
    return true;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelSoundCheckAttempt();
      uploadAbortRef.current?.abort();
      isRecordingRef.current = false;
      clearInterval(prepTimerRef.current);
      const recorder = mediaRecorderRef.current;
      if (recorder) {
        recorder.onstop = null;
        recorder.ondataavailable = null;
        recorder.onerror = null;
        if (recorder.state !== 'inactive') recorder.stop();
      }
      releaseMicrophone();
      visualPresence.stop();
      if (readerRef.current?.readyState === 1) readerRef.current.abort();
      if (decodeCtxRef.current && decodeCtxRef.current.state !== 'closed') void Promise.resolve(decodeCtxRef.current.close()).catch(() => {});
      if (draftRef.current?.url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(draftRef.current.url);
    };
  }, []);

  useEffect(() => {
    const stored = readRecordingSessionValue('speakup_current_topic');
    try {
      const selected = stored ? JSON.parse(stored) : null;
      if (!selected?.title) throw new Error('Missing topic');
      topicSelectionRef.current = true;
      setTopic(selected);
      setGoal(selected.goal || readRecordingSessionValue('speakup_practice_goal') || 'Clear opening, one example, strong conclusion');
    } catch (_) {
      topicSelectionRef.current = false;
      // A saved take may supply its original topic after browser storage loads.
    }
    prepTimerRef.current = setInterval(() => {
      setCountdown(c => {
        if (c <= 1) {
          clearInterval(prepTimerRef.current);
          setIsPreparing(false);
          return 0;
        }
        return c - 1;
      });
    }, 1000);
    return () => clearInterval(prepTimerRef.current);
  }, [setLocation]);

  useEffect(() => {
    let cancelled = false;
    cancelSoundCheckAttempt();
    pauseDetectionRef.current = standardPauseDetection();
    setSoundCheckOpen(false);
    setSoundCheckStatus('idle');
    setSoundCheckError('');
    ++saveVersionRef.current;
    setStorageStatus('');
    setDeliveryMetrics(null);
    setAnalysisError('');
    setTranscript('');
    setDuration(0);
    setRecordedBytes(0);
    setCameraEnabled(false);
    setSpeechRecognitionStatus(SpeechRecognition ? 'waiting' : 'unavailable');
    rollingWpmRef.current.reset();
    setRollingWpm(null);
    transcriptRef.current = '';
    durationRef.current = 0;
    recordedBytesRef.current = 0;
    setLoadingRecovery(true);
    setRecovery(null);
    setDraft(null);
    draftRef.current = null;
    takeRef.current = null;
    visualMetricsRef.current = undefined;
    visualPresence.reset();
    storeRef.current = userId ? createRecordingDraftStore(userId) : null;
    if (!userId) return () => { cancelled = true; };
    void storeRef.current!.load().then(saved => {
      if (cancelled || !mountedRef.current) return;
      if (saved) {
        setRecovery(saved);
        if (!topicSelectionRef.current) {
          setTopic(saved.topic);
          setGoal(saved.goal);
        }
        clearInterval(prepTimerRef.current);
        setIsPreparing(false);
      } else if (!topicSelectionRef.current) {
        toast.error('Choose a topic to start practicing.');
        setLocation('/practice');
      } else {
        setSoundCheckOpen(true);
      }
    }).catch(() => {
      if (!cancelled && mountedRef.current) {
        setStorageStatus('Device storage is unavailable. Recording still works, but recovery after leaving is unavailable.');
        if (!topicSelectionRef.current) setLocation('/practice');
        else setSoundCheckOpen(true);
      }
    }).finally(() => { if (!cancelled && mountedRef.current) setLoadingRecovery(false); });
    return () => {
      cancelled = true;
      cancelSoundCheckAttempt();
      uploadAbortRef.current?.abort();
      isRecordingRef.current = false;
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        recorder.ondataavailable = null;
        recorder.onerror = null;
        recorder.stop();
      }
      releaseMicrophone();
      visualPresence.stop();
      setIsRecording(false);
      setIsStarting(false);
      setIsProcessing(false);
      isProcessingRef.current = false;
      if (draftRef.current?.url) URL.revokeObjectURL(draftRef.current.url);
    };
  }, [userId, setLocation]);

  useEffect(() => {
    if (!isRecording) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    const keepTake = (event: MouseEvent) => {
      const anchor = (event.target as Element | null)?.closest?.('a[href]');
      if (!anchor || anchor.getAttribute('href')?.startsWith('#') || anchor.getAttribute('target') === '_blank') return;
      event.preventDefault();
      event.stopPropagation();
      toast.info('Stop your recording to save the take before leaving.');
    };
    document.addEventListener('click', keepTake, true);
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', keepTake, true);
    };
  }, [isRecording]);

  const resumeSavedTake = () => {
    if (!recovery || recovery.userId !== userId || isProcessingRef.current) return;
    let url = '';
    try { url = URL.createObjectURL(recovery.blob); } catch (_) {}
    const restored = { ...recovery, url };
    setTopic(recovery.topic);
    setGoal(recovery.goal);
    takeRef.current = recovery;
    draftRef.current = restored;
    setDraft(restored);
    setDeliveryMetrics(recovery.metrics || null);
    setDuration(recovery.duration);
    setTranscript(recovery.transcript);
    visualMetricsRef.current = recovery.visualPresenceMetrics;
    durationRef.current = recovery.duration;
    transcriptRef.current = recovery.transcript;
    setRecovery(null);
    setStorageStatus('Saved take restored from this device.');
    if (recordingExceedsUploadLimit(recovery.blob)) setAnalysisError(recordingTooLargeMessage);
    else if (!recovery.complete) setAnalysisError(recovery.duration < 5 ? 'This interrupted take is under 5 seconds. Record again for useful feedback.' : 'This take was interrupted. Replay the recovered audio before analyzing; its ending may be missing.');
  };

  useEffect(() => {
    if (!draft) return;
    if (recordingExceedsUploadLimit(draft.blob)) {
      setDeliveryMetrics(null);
      setAnalysisError(recordingTooLargeMessage);
      return;
    }
    let cancelled = false;
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    let context: AudioContext | undefined;
    const decode = async () => {
      try {
        if (!AudioContextClass || typeof draft.blob.arrayBuffer !== 'function') return;
        context = new AudioContextClass();
        decodeCtxRef.current = context!;
        if (typeof context!.decodeAudioData !== 'function') return;
        const buffer = await context!.decodeAudioData(await draft.blob.arrayBuffer());
        if (cancelled || !mountedRef.current || draftRef.current !== draft || isProcessingRef.current) return;
        const samples = new Float32Array(buffer.length);
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
          const channelSamples = buffer.getChannelData(channel);
          for (let index = 0; index < samples.length; index++) samples[index] += channelSamples[index] / buffer.numberOfChannels;
        }
        const pauseDetection = draft.pauseDetection || draft.metrics?.pauseDetection || standardPauseDetection();
        const metrics = measureAudio(samples, buffer.sampleRate, pauseDetection);
        if (Math.abs(metrics.audioDuration - draft.duration) <= 3) {
          setDeliveryMetrics(metrics);
          const updated = { ...draft, pauseDetection: { ...pauseDetection }, metrics };
          draftRef.current = updated;
          takeRef.current = updated;
          setDraft(current => current === draft ? updated : current);
          persistTake(updated);
        }
      } catch (_) {
        // Audio decoding varies by browser; replay and analysis can still proceed.
      } finally {
        if (context && context.state !== 'closed') await Promise.resolve(context.close()).catch(() => {});
        if (decodeCtxRef.current === context) decodeCtxRef.current = null;
      }
    };
    void decode();
    return () => {
      cancelled = true;
      if (context && context.state !== 'closed') void Promise.resolve(context.close()).catch(() => {});
    };
  }, [draft?.blob, draft?.clientRequestId]);

  const refreshAudioInputs = async () => {
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.enumerateDevices) return;
    try {
      const devices = await mediaDevices.enumerateDevices();
      if (!mountedRef.current || ownerRef.current !== userId) return;
      const inputs = devices.filter(device => device.kind === 'audioinput');
      setAudioInputs(inputs);
      setSelectedInputId(current => (current && inputs.some(device => device.deviceId === current) ? current : (inputs[0]?.deviceId || '')));
      if (!inputs.length) setDeviceError('No microphone was found. Connect one, then try again.');
    } catch {
      // Device enumeration may be unavailable; recording can still use the default input.
    }
  };

  useEffect(() => {
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.enumerateDevices) return;
    void refreshAudioInputs();
    const onChange = () => { void refreshAudioInputs(); };
    mediaDevices.addEventListener?.('devicechange', onChange);
    return () => { mediaDevices.removeEventListener?.('devicechange', onChange); };
  }, [userId]);

  useEffect(() => {
    const permissions = (navigator as Navigator & { permissions?: Permissions }).permissions;
    if (!permissions?.query) { setMicPermission('unsupported'); return; }
    let status: PermissionStatus | undefined;
    let cancelled = false;
    void permissions.query({ name: 'microphone' as PermissionName }).then(result => {
      if (cancelled) return;
      status = result;
      const apply = () => { if (!cancelled && mountedRef.current) setMicPermission(result.state as 'granted' | 'denied' | 'prompt'); };
      apply();
      result.onchange = apply;
      if (result.state === 'granted') void refreshAudioInputs();
    }).catch(() => { if (!cancelled) setMicPermission('unsupported'); });
    return () => { cancelled = true; if (status) status.onchange = null; };
  }, [userId]);

  const startVisualizer = async (owner: string, deviceId?: string) => {
    if (window.isSecureContext === false) {
      throw Object.assign(new Error('Insecure context'), { name: 'SecurityError' });
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw Object.assign(new Error('Media devices unavailable'), { name: 'NotSupportedError' });
    }
    const constraints: MediaStreamConstraints = { audio: deviceId ? { deviceId: { exact: deviceId } } : true };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    if (!mountedRef.current || !isRecordingRef.current || ownerRef.current !== owner) {
      stream.getTracks().forEach(track => track.stop());
      throw new Error('Recording page closed');
    }
    stream.getTracks().forEach(track => {
      track.onended = () => {
        if (!mountedRef.current || ownerRef.current !== owner || !isRecordingRef.current || stoppingRef.current) return;
        toast.error('Microphone disconnected. Saving the take you have so far.');
        stopRecording();
      };
    });
    streamRef.current = stream;
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    try {
      audioCtxRef.current = new AudioContextClass();
      analyserRef.current = audioCtxRef.current!.createAnalyser();
      sourceRef.current = audioCtxRef.current!.createMediaStreamSource(stream);
      sourceRef.current.connect(analyserRef.current);
      analyserRef.current.fftSize = 256;
      const data = new Uint8Array(analyserRef.current.frequencyBinCount);
      const draw = () => {
        if (!mountedRef.current || !isRecordingRef.current) return;
        rafRef.current = requestAnimationFrame(draw);
        const canvas = canvasRef.current;
        const context = canvas?.getContext('2d');
        if (!canvas || !context || !analyserRef.current) return;
        analyserRef.current.getByteFrequencyData(data);
        context.clearRect(0, 0, canvas.width, canvas.height);
        const count = 48;
        const width = canvas.width / count;
        context.fillStyle = 'hsl(24, 90%, 55%)';
        for (let index = 0; index < count; index++) {
          const height = Math.max(4, data[Math.floor(index * data.length / count)] / 255 * canvas.height * 0.85);
          context.fillRect(index * width + 2, (canvas.height - height) / 2, width - 4, height);
        }
      };
      draw();
    } catch (_) {
      // The microphone remains usable if the browser cannot draw a waveform.
    }
  };

  const startRecording = async (options?: { consentGranted: true }) => {
    if (!consentAcknowledged && !options?.consentGranted) {
      setConsentDialogOpen(true);
      return;
    }
    if (isRecordingRef.current || stoppingRef.current || isProcessingRef.current || soundCheckAbortRef.current || loadingRecovery || recovery || !userId || draftRef.current) return;
    if (typeof MediaRecorder === 'undefined') {
      const message = microphoneErrorMessage(null, { secureContext: window.isSecureContext, hasMediaDevices: !!navigator.mediaDevices?.getUserMedia, hasMediaRecorder: false });
      setDeviceError(`${message.title} ${message.description}`);
      toast.error(message.title, { description: message.description });
      return;
    }
    const pauseDetection = { ...pauseDetectionRef.current };
    isRecordingRef.current = true;
    setIsStarting(true);
    setDeviceError('');
    clearInterval(prepTimerRef.current);
    setIsPreparing(false);
    durationRef.current = 0;
    transcriptRef.current = '';
    rollingWpmRef.current.reset();
    setDuration(0);
    setTranscript('');
    setRollingWpm(null);
    setAnalysisError('');
    chunksRef.current = [];
    recordedBytesRef.current = 0;
    setRecordedBytes(0);
    automaticStopRef.current = null;
    visualMetricsRef.current = undefined;
    visualPresence.reset();
    setSpeechRecognitionStatus(SpeechRecognition ? 'waiting' : 'unavailable');
    try {
      await startVisualizer(userId, selectedInputId || undefined);
      if (!mountedRef.current) return;
      const isTypeSupported = typeof MediaRecorder.isTypeSupported === 'function' ? MediaRecorder.isTypeSupported.bind(MediaRecorder) : undefined;
      const format = pickSupportedRecordingMimeType({ isTypeSupported });
      const recorder = format ? new MediaRecorder(streamRef.current!, { mimeType: format.mimeType }) : new MediaRecorder(streamRef.current!);
      mediaRecorderRef.current = recorder;
      void refreshAudioInputs();
      recorder.ondataavailable = event => {
        if (!mountedRef.current || (!isRecordingRef.current && !stoppingRef.current) || event.data.size === 0) return;
        chunksRef.current.push(event.data);
        recordedBytesRef.current += event.data.size;
        setRecordedBytes(recordedBytesRef.current);
        const now = Date.now();
        const elapsed = recordingElapsedSeconds(recordingStartedAtRef.current!, now);
        const automaticStop = automaticRecordingStopReason(elapsed, recordedBytesRef.current);
        if (isRecordingRef.current && automaticStop) {
          durationRef.current = elapsed;
          setDuration(elapsed);
          automaticStopRef.current = automaticStop;
          stopRecording();
          return;
        }
        if (isRecordingRef.current && takeRef.current && now - lastCheckpointRef.current >= 3000) {
          lastCheckpointRef.current = now;
          const partial = { ...takeRef.current, blob: new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' }), duration: elapsed, transcript: transcriptRef.current.trim(), updatedAt: now };
          takeRef.current = partial;
          persistTake(partial);
        }
      };
      recorder.onerror = () => {
        if (!mountedRef.current || ownerRef.current !== userId) return;
        toast.error('Recording stopped because the browser reported a media error. Any recovery copy remains on this device.');
        if (recorder.state !== 'inactive' && isRecordingRef.current && !stoppingRef.current) {
          stopRecording();
          return;
        }
        isRecordingRef.current = false;
        stoppingRef.current = false;
        setIsRecording(false);
        setIsProcessing(false);
        visualPresence.stop();
        releaseMicrophone();
      };
      const startedAt = Date.now();
      recordingStartedAtRef.current = startedAt;
      rollingWpmRef.current.reset(startedAt);
      const previousId = Number(readRecordingSessionValue('speakup_retry_session'));
      takeRef.current = {
        userId, clientRequestId: createRequestId(), blob: new Blob(), topic,
        duration: 0, transcript: '', mimeType: recorder.mimeType || 'audio/webm',
        pauseDetection,
        ...(Number.isInteger(previousId) && previousId > 0 ? { previousId } : {}),
        mode: practiceMode(topic.practiceMode || readRecordingSessionValue('speakup_practice_mode')),
        goal, complete: false, updatedAt: startedAt,
      };
      lastCheckpointRef.current = 0;
      recorder.start(1000);
      setIsRecording(true);
      if (cameraEnabled) void visualPresence.start();
      durationTimerRef.current = window.setInterval(() => {
        if (!mountedRef.current) return;
        const now = Date.now();
        durationRef.current = recordingElapsedSeconds(startedAt, now);
        setDuration(durationRef.current);
        setRollingWpm(recognitionRef.current ? rollingWpmRef.current.estimate(now) : null);
        if (durationRef.current >= MAX_RECORDING_DURATION_SECONDS && isRecordingRef.current) {
          automaticStopRef.current = 'duration';
          stopRecording();
        }
      }, 1000);
    } catch (error) {
      if (ownerRef.current !== userId) return;
      isRecordingRef.current = false;
      releaseMicrophone();
      visualPresence.stop();
      if (mountedRef.current) {
        setIsRecording(false);
        const message = microphoneErrorMessage(error, { secureContext: window.isSecureContext, hasMediaDevices: !!navigator.mediaDevices?.getUserMedia, hasMediaRecorder: typeof MediaRecorder !== 'undefined' });
        setDeviceError(`${message.title} ${message.description}`);
        toast.error(message.title, { description: message.description });
      }
      return;
    } finally {
      if (mountedRef.current && ownerRef.current === userId) setIsStarting(false);
    }
    if (!mountedRef.current) return;
    if (SpeechRecognition) {
      try {
        const recognition = new SpeechRecognition();
        recognitionRef.current = recognition;
        recognition.continuous = true;
        recognition.interimResults = true;
        let finalTranscript = '';
        recognition.onresult = (event: any) => {
          if (!mountedRef.current || !isRecordingRef.current) return;
          let interim = '';
          for (let index = event.resultIndex; index < event.results.length; index++) {
            if (event.results[index].isFinal) finalTranscript += event.results[index][0].transcript + ' ';
            else interim += event.results[index][0].transcript;
          }
          transcriptRef.current = finalTranscript + interim;
          setTranscript(transcriptRef.current);
          setRollingWpm(rollingWpmRef.current.observeTranscript(transcriptRef.current, Date.now()));
          if (transcriptRef.current.trim()) setSpeechRecognitionStatus('listening');
        };
        recognition.onerror = (event: any) => {
          if (!mountedRef.current || !isRecordingRef.current || event?.error === 'aborted') return;
          if (event?.error === 'no-speech') { setSpeechRecognitionStatus(transcriptRef.current.trim() ? 'listening' : 'waiting'); return; }
          recognition.onend = null;
          recognitionRef.current = null;
          rollingWpmRef.current.reset();
          setRollingWpm(null);
          setSpeechRecognitionStatus('unavailable');
          try { recognition.abort(); } catch (_) {}
        };
        recognition.onend = () => {
          if (mountedRef.current && isRecordingRef.current) {
            try { recognition.start(); } catch (_) {
              recognitionRef.current = null;
              rollingWpmRef.current.reset();
              setRollingWpm(null);
              setSpeechRecognitionStatus('unavailable');
            }
          }
        };
        recognition.start();
      } catch (_) {
        rollingWpmRef.current.reset();
        setRollingWpm(null);
        setSpeechRecognitionStatus('unavailable');
        toast.info('Your recording will be transcribed during analysis.');
      }
    }
  };

  const continueAfterConsent = () => {
    rememberRecordingConsent();
    setConsentAcknowledged(true);
    setConsentDialogOpen(false);
    void startRecording({ consentGranted: true });
  };

  const requestRecording = () => startRecording();

  const toggleCamera = () => {
    if (isStarting || isProcessingRef.current || stoppingRef.current) return;
    if (cameraEnabled) {
      setCameraEnabled(false);
      const snapshot = visualPresence.stop();
      if (snapshot) {
        visualMetricsRef.current = snapshot;
        if (takeRef.current) takeRef.current = { ...takeRef.current, visualPresenceMetrics: snapshot };
      }
      return;
    }
    setCameraEnabled(true);
    if (isRecordingRef.current) void visualPresence.start();
  };

  const toggleBodyLanguage = () => {
    if (isStarting || isProcessingRef.current || stoppingRef.current) return;
    if (bodyLanguageEnabled) {
      setBodyLanguageEnabled(false);
      const snapshot = bodyLanguage.stop();
      if (snapshot) {
        bodyLanguageMetricsRef.current = snapshot;
        if (takeRef.current) takeRef.current = { ...takeRef.current, bodyLanguageMetrics: snapshot };
      }
      return;
    }
    setBodyLanguageEnabled(true);
    if (isRecordingRef.current) void bodyLanguage.start();
  };

  function stopRecording() {
    const recorder = mediaRecorderRef.current;
    if (!isRecordingRef.current || stoppingRef.current || !recorder || recorder.state === 'inactive') return;
    stoppingRef.current = true;
    if (recordingStartedAtRef.current !== null) {
      durationRef.current = recordingElapsedSeconds(recordingStartedAtRef.current, Date.now());
      setDuration(durationRef.current);
    }
    isRecordingRef.current = false;
    setIsRecording(false);
    setIsProcessing(true);
    const visualMetrics = visualPresence.stop() || visualMetricsRef.current;
    visualMetricsRef.current = visualMetrics;
    const bodyMetrics = bodyLanguage.stop() || bodyLanguageMetricsRef.current;
    bodyLanguageMetricsRef.current = bodyMetrics;
    recorder.onstop = () => {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      recorder.onerror = null;
      stoppingRef.current = false;
      if (!mountedRef.current) return;
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
      let url = '';
      try { if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') url = URL.createObjectURL(blob); } catch (_) {}
      if (!takeRef.current) return;
      const recorded: RecordingDraft = { ...takeRef.current, blob, url, duration: durationRef.current, transcript: transcriptRef.current.trim(), mimeType: recorder.mimeType || 'audio/webm', complete: true, updatedAt: Date.now(), ...(visualMetrics ? { visualPresenceMetrics: visualMetrics } : {}), ...(bodyMetrics ? { bodyLanguageMetrics: bodyMetrics } : {}) };
      const automaticStop = automaticStopRef.current;
      automaticStopRef.current = null;
      takeRef.current = recorded;
      recordedBytesRef.current = blob.size;
      setRecordedBytes(blob.size);
      persistTake(recorded);
      draftRef.current = recorded;
      setDraft(recorded);
      setIsProcessing(false);
      if (!blob.size) setAnalysisError('No audio was captured. Record again to create a new take.');
      else if (recordingExceedsUploadLimit(blob)) setAnalysisError(recordingTooLargeMessage);
      if (automaticStop) {
        const feedback = automaticRecordingStopFeedback(automaticStop);
        const identity = recordingDraftIdentity(recorded);
        toast.info(feedback.title, {
          description: feedback.description,
          duration: 15_000,
          action: {
            label: AUTOMATIC_STOP_ACTION_LABEL,
            onClick: () => {
              if (!discardAndStartOver(identity)) toast.info('That take is no longer current, so it was not discarded.');
            },
          },
        });
      }
    };
    recorder.stop();
    releaseMicrophone();
  }

  const convertBlobToBase64 = (blob: Blob): Promise<string> => {
    if (recordingExceedsUploadLimit(blob)) return Promise.reject(new Error(recordingTooLargeMessage));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      readerRef.current = reader;
      reader.onloadend = () => {
        readerRef.current = null;
        const result = typeof reader.result === 'string' ? reader.result.split(',')[1] : '';
        if (result) resolve(result);
        else reject(new Error('Unable to read this recording. Try analyzing again.'));
      };
      reader.onerror = () => reject(new Error('Unable to read this recording. Try analyzing again.'));
      reader.onabort = () => reject(new Error('Reading the recording was cancelled.'));
      reader.readAsDataURL(blob);
    });
  };

  const checkAudioSilence = async (blob: Blob): Promise<boolean> => {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass || typeof blob.arrayBuffer !== 'function') return false;
    let context: AudioContext | undefined;
    try {
      context = new AudioContextClass();
      const buffer = await context.decodeAudioData(await blob.arrayBuffer());
      const samples = new Float32Array(buffer.length);
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const channelSamples = buffer.getChannelData(channel);
        for (let index = 0; index < samples.length; index++) samples[index] += channelSamples[index] / buffer.numberOfChannels;
      }
      let sumSquares = 0;
      for (let index = 0; index < samples.length; index++) sumSquares += samples[index] * samples[index];
      const rms = Math.sqrt(sumSquares / samples.length);
      return rms < 0.01;
    } catch (_) {
      return false;
    } finally {
      if (context && context.state !== 'closed') await Promise.resolve(context.close()).catch(() => {});
    }
  };

  const submitSession = async () => {
    const currentDraft = draftRef.current;
    if (!mountedRef.current || !currentDraft || currentDraft.userId !== userId || isProcessingRef.current) return;
    if (!topic || currentDraft.duration < 5 || !currentDraft.blob.size) {
      setAnalysisError('Speak for at least 5 seconds before analyzing. Record again when you are ready.');
      return;
    }
    if (recordingExceedsUploadLimit(currentDraft.blob)) {
      setAnalysisError(recordingTooLargeMessage);
      return;
    }
    isProcessingRef.current = true;
    setIsProcessing(true);
    setUploadProgress(null);
    setAnalysisError('');
    const ownerStore = storeRef.current;
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    const fail = (message: string) => {
      if (!mountedRef.current) return;
      isProcessingRef.current = false;
      setIsProcessing(false);
      setAnalysisError(message);
      toast.error(message);
    };
    // Begin reading the recording synchronously (keeps the review→analysis
    // handoff responsive and lets an unmount cancel the reader deterministically),
    // then decode it in parallel to reject silent takes before spending an
    // upload and an AI call.
    const conversion = convertBlobToBase64(currentDraft.blob);
    try {
      if (await checkAudioSilence(currentDraft.blob)) {
        conversion.catch(() => {});
        fail('No speech was detected in this recording. Record again and speak for at least 5 seconds.');
        return;
      }
      const audio = await conversion;
      if (!mountedRef.current) return;
      const submissionDraft = draftRef.current;
      if (!submissionDraft || submissionDraft.clientRequestId !== currentDraft.clientRequestId) {
        fail('This take changed while it was being prepared. Review the current take and try again.');
        return;
      }
      const wordCount = submissionDraft.transcript.split(/\s+/).filter(Boolean).length;
      const sentenceCount = submissionDraft.transcript.split(/[.!?]+/).filter(part => part.trim()).length;
      const session = await analyzeRecording({
        topic: submissionDraft.topic.title,
        category: submissionDraft.topic.category,
        difficulty: submissionDraft.topic.difficulty,
        practiceMode: submissionDraft.mode,
        clientRequestId: submissionDraft.clientRequestId,
        duration: submissionDraft.duration,
        transcript: submissionDraft.transcript || undefined,
        wordCount: wordCount || undefined,
        sentenceCount: sentenceCount || undefined,
        audio,
        audioMimeType: submissionDraft.mimeType.split(';')[0] as 'audio/webm' | 'audio/wav' | 'audio/mp4' | 'audio/ogg',
        ...(submissionDraft.metrics ? { deliveryMetrics: submissionDraft.metrics } : {}),
        ...(submissionDraft.visualPresenceMetrics ? { visualPresenceMetrics: submissionDraft.visualPresenceMetrics } : {}),
      }, {
        signal: controller.signal,
        jobId: submissionDraft.analysisJobId,
        onQueued: async id => {
          submissionDraft.analysisJobId = id;
          if (takeRef.current?.clientRequestId === submissionDraft.clientRequestId) takeRef.current.analysisJobId = id;
          if (draftRef.current?.clientRequestId === submissionDraft.clientRequestId) draftRef.current.analysisJobId = id;
          if (ownerStore) await ownerStore.save(draftRef.current?.clientRequestId === submissionDraft.clientRequestId ? draftRef.current : submissionDraft).catch(() => {});
        },
        onJobFailed: async () => {
          submissionDraft.analysisJobId = undefined;
          if (takeRef.current?.clientRequestId === submissionDraft.clientRequestId) takeRef.current.analysisJobId = undefined;
          if (draftRef.current?.clientRequestId === submissionDraft.clientRequestId) draftRef.current.analysisJobId = undefined;
          if (ownerStore) await ownerStore.save(draftRef.current?.clientRequestId === submissionDraft.clientRequestId ? draftRef.current : submissionDraft).catch(() => {});
        },
        onProgress: progress => { if (mountedRef.current && !controller.signal.aborted) setUploadProgress(progress); },
      });
      if (draftRef.current?.clientRequestId === submissionDraft.clientRequestId) {
        if (submissionDraft.url) URL.revokeObjectURL(submissionDraft.url);
        draftRef.current = null;
        takeRef.current = null;
      }
      ++saveVersionRef.current;
      if (ownerStore) await ownerStore.delete().catch(() => {
        if (mountedRef.current) toast.info('Analysis is ready, but the saved device copy could not be removed.');
      });
      if (!mountedRef.current || controller.signal.aborted) return;
      const previousId = submissionDraft.previousId;
      removeRecordingSessionValue('speakup_current_topic');
      removeRecordingSessionValue('speakup_retry_session');
      toast.success('Your speech analysis is ready.');
      setLocation(`/analysis/${session.id}${previousId ? `?compare=${previousId}` : ''}`);
    } catch (error) {
      if (controller.signal.aborted) return;
      fail(error instanceof Error ? error.message : 'Unable to process this recording. Please retry.');
    }
  };

  useEffect(() => {
    if (draft?.analysisJobId && !isProcessingRef.current) void submitSession();
  }, [draft?.analysisJobId]);

  const recordAgain = () => {
    discardAndStartOver();
  };

  if (loadingRecovery || (draft && draft.userId !== userId) || (recovery && recovery.userId !== userId)) return <div role="status" className="p-8 text-center text-muted-foreground">Checking for a saved take…</div>;
  if (!topic) return null;
  const activeStep = draft || recovery ? 2 : isPreparing ? 0 : 1;
  const busy = isProcessing;
  const draftOverLimit = draft ? recordingExceedsUploadLimit(draft.blob) : false;
  const wordCount = (draft?.transcript || transcript).split(/\s+/).filter(Boolean).length;
  const liveWpm = isRecording && speechRecognitionStatus === 'listening' ? rollingWpm : null;
  const livePacingBand = liveWpm === null ? null : pacingBand(liveWpm);
  const sizeProgress = recordingSizeProgress(recordedBytes);
  const tips = Array.isArray(topic.tips) && topic.tips.length ? topic.tips.slice(0, 3) : ['Open with your main point.', 'Bring it to life with one concrete example.', 'Finish with a takeaway your listener can remember.'];

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-6xl mx-auto space-y-6 animate-in fade-in duration-500">
      <Dialog open={soundCheckOpen} onOpenChange={open => { if (!open) skipSoundCheck(); }}>
        <DialogContent aria-describedby="sound-check-description">
          <DialogHeader>
            <DialogTitle>Optional 3-second Sound Check</DialogTitle>
            <DialogDescription id="sound-check-description">Tune local pause detection to the background level in your room before this new take.</DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
            <li>Your microphone is requested only after you choose Start Sound Check.</li>
            <li>Stay quiet while a 1-second warm-up is discarded, followed by about 2 seconds of ambient loudness sampling.</li>
            <li>Processing happens in this browser. No Sound Check audio, raw samples, or device identifiers are retained or uploaded.</li>
            <li>Only the pause-detection method and a bounded local setting are saved with a take. Skipping never prevents recording.</li>
          </ul>
          <div role="status" aria-live="polite" className="min-h-10 rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">
            {soundCheckStatus === 'running' ? 'Listening to the room. Please stay quiet…'
              : soundCheckStatus === 'complete' ? 'Sound Check complete. You can use this local setting or retry.'
                : soundCheckStatus === 'failed' ? soundCheckError
                  : 'Ready when you are. No microphone access has been requested.'}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={skipSoundCheck}>Skip</Button>
            {soundCheckStatus === 'complete' && <Button type="button" variant="outline" onClick={() => void startSoundCheck()}>Retry</Button>}
            {soundCheckStatus === 'failed' && <Button type="button" onClick={() => void startSoundCheck()}>Retry</Button>}
            {soundCheckStatus === 'idle' && <Button type="button" onClick={() => void startSoundCheck()}>Start Sound Check</Button>}
            {soundCheckStatus === 'running' && <Button type="button" disabled><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Running Sound Check…</Button>}
            {soundCheckStatus === 'complete' && <Button type="button" onClick={acceptSoundCheck}><Check className="mr-2 h-4 w-4" /> Use calibrated setting</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={consentDialogOpen} onOpenChange={setConsentDialogOpen}>
        <DialogContent aria-describedby="recording-consent-description">
          <DialogHeader>
            <DialogTitle>Before recording or optional camera access</DialogTitle>
            <DialogDescription id="recording-consent-description">Please review how this recording, transcript, and any optional local camera estimates may be processed and stored.</DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
            <li>Browser speech recognition, when available, may be processed by your browser vendor.</li>
            <li>If you turn on the camera, MediaPipe model files are downloaded and sampled frames are processed only in this browser. Video is never recorded, uploaded, or stored; Analyze sends only bounded aggregate estimates and sample counts.</li>
            <li>Analyze sends your audio and transcript to the configured AI provider.</li>
            <li>Interrupted drafts may live in IndexedDB on this device for recovery.</li>
            <li>Successful recordings remain server-side until report or account deletion, or until retention settings remove them.</li>
          </ul>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConsentDialogOpen(false)}>Cancel</Button>
            <Button type="button" onClick={continueAfterConsent}>Continue</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div><p className="text-sm font-semibold text-primary mb-2">Practice studio</p><h1 className="text-fluid-page-title font-extrabold tracking-tight">Find your voice.</h1><p className="text-muted-foreground mt-1">Take a breath. Make your point. Learn from each take.</p></div>
        <ol aria-label="Recording progress" className="flex items-center gap-3 text-xs sm:text-sm">
          {['Prepare', 'Record', 'Review'].map((step, index) => <li key={step} aria-current={activeStep === index ? 'step' : undefined} className={`flex items-center gap-2 ${activeStep === index ? 'text-primary font-semibold' : 'text-muted-foreground'}`}><span className={`h-7 w-7 rounded-full flex items-center justify-center border ${index <= activeStep ? 'bg-primary/10 border-primary/30 text-primary' : 'border-border'}`}>{index < activeStep ? <Check className="w-3.5 h-3.5" /> : index + 1}</span>{step}</li>)}
        </ol>
      </div>
      <div className="grid lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)] gap-6 items-start">
        <aside className="order-2 space-y-5 lg:order-1">
          <Card className="border-border/60 bg-card/70 shadow-sm overflow-hidden">
            <CardContent className="p-6 space-y-5">
              <div className="flex items-center justify-between gap-3"><span className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-bold">{topic.category}</span><span className="text-xs capitalize text-muted-foreground">{topic.difficulty}</span></div>
              <h2 className="text-2xl font-bold leading-snug">{topic.title}</h2>
              <div className="p-4 rounded-xl bg-primary/5 border border-primary/15"><p className="text-sm font-semibold text-primary flex items-center gap-2 mb-2"><Target className="h-4 w-4" /> Today's focus</p><p className="text-sm font-medium">{goal}</p></div>
              <p className="text-sm text-muted-foreground">Aim for 1–2 minutes. An imperfect take is a useful take.</p>
            </CardContent>
          </Card>
          <Card className="border-border/50 bg-card/40"><CardContent className="p-6"><h3 className="text-sm font-semibold flex items-center gap-2 mb-4"><Lightbulb className="w-4 h-4 text-primary" /> A little structure helps</h3><ol className="space-y-3">{tips.map((tip: string, index: number) => <li key={index} className="flex gap-3 text-sm text-muted-foreground"><span className="text-primary font-semibold">0{index + 1}</span><span>{tip}</span></li>)}</ol></CardContent></Card>
        </aside>
        <Card className="order-1 border-border/50 shadow-xl shadow-primary/5 bg-card/80 relative lg:order-2">
          <LiveCoachingHUD stream={streamRef.current} enabled={isRecording && Boolean(streamRef.current)} />
          <div className="px-6 py-4 border-b border-border/50 flex justify-between items-center gap-3"><h2 className="text-sm font-semibold flex items-center gap-2"><AudioLines className="w-4 h-4 text-primary" /> {draft ? 'Your latest take' : 'Recording room'}</h2><div className="flex items-center gap-3"><span className={`text-xs flex items-center gap-2 ${isRecording ? 'text-primary' : 'text-muted-foreground'}`}><span className={`h-2 w-2 rounded-full ${isRecording ? 'bg-primary animate-pulse' : 'bg-muted-foreground/50'}`} />{isRecording ? 'Live' : draft ? 'Ready to review' : 'Ready when you are'}</span>{liveWpm !== null && <output aria-label="Estimated rolling speaking pace" className="font-mono text-sm font-bold tabular-nums">{liveWpm} <span className="font-sans text-[10px] font-medium text-muted-foreground">WPM</span></output>}</div></div>
          <CardContent className="p-5 sm:p-8 min-h-[470px] flex flex-col justify-center">
            {storageStatus && <p role="status" className="mb-5 text-xs text-muted-foreground border border-border/50 bg-background/50 rounded-lg p-3">{storageStatus}</p>}
            {busy && uploadProgress?.stage && <p role="status" aria-live="polite" className="mb-4 text-sm text-muted-foreground">{uploadProgress.stage === 'queued' ? 'Your recording is queued.' : uploadProgress.stage === 'transcribing' ? 'Transcribing your recording…' : uploadProgress.stage === 'grading' ? 'Preparing your feedback…' : 'Finishing your report…'} You can return to this saved take while analysis continues.</p>}
            {!recovery && !draft && !isRecording && <details className="mb-5 rounded-xl border border-border/60 bg-background/50 p-4 text-left"><summary className="cursor-pointer text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">Recording privacy and data use</summary><p className="mt-2 text-xs leading-relaxed text-muted-foreground">The optional Sound Check processes ambient loudness locally without retaining audio or device identifiers. Speech recognition may use your browser vendor. Optional camera frames are processed locally and are never recorded, uploaded, or stored; only bounded aggregate estimates are saved if you analyze. Analyze sends audio and transcript to the configured AI provider. Interrupted drafts may remain in IndexedDB on this device; successful recordings remain server-side until report or account deletion, or retention settings remove them.</p></details>}
            {!recovery && !draft && <div className="mb-5 order-1"><VisualPresenceCamera videoRef={visualPresence.videoRef} enabled={cameraEnabled} recording={isRecording} disabled={isStarting || busy} status={visualPresence.status} error={visualPresence.error} metrics={visualPresence.metrics} cue={visualPresence.cue} onToggle={toggleCamera} /></div>}
            {!recovery && !draft && <div className="mb-5 order-1"><BodyLanguageCamera videoRef={bodyLanguageVideoRef} enabled={bodyLanguageEnabled} recording={isRecording} disabled={isStarting || busy} status={bodyLanguage.status} error={bodyLanguage.error} metrics={bodyLanguage.metrics} cue={bodyLanguage.cue} onToggle={toggleBodyLanguage} /></div>}
            {recovery ? (
              <div className="space-y-6">
                <div><p className="text-sm font-semibold text-primary mb-2">Saved on this device</p><h3 className="text-2xl font-bold">Your take is still here.</h3><p className="text-sm text-muted-foreground mt-2">{recovery.complete ? 'Resume your saved take to replay it and get feedback.' : 'An interrupted recording was recovered. Its ending may be missing; replay it before deciding to analyze.'}</p></div>
                <div className="rounded-2xl border border-border/50 p-5"><p className="font-semibold">{recovery.topic.title}</p><p className="text-sm text-muted-foreground mt-2">{formatTime(recovery.duration)} • {recovery.complete ? 'Stopped recording' : 'Interrupted take'}</p></div>
                <div className="flex flex-col sm:flex-row gap-3"><Button size="lg" onClick={resumeSavedTake} className="flex-1">Resume saved take</Button><Button size="lg" variant="outline" onClick={() => confirmDiscard()}>Discard</Button></div>
                <p className="text-xs text-muted-foreground">This saved take belongs to your account and stays in this browser until discarded or successfully analyzed.</p>
              </div>
            ) : draft ? (
              <div className="space-y-6">
                <div><p className="text-sm font-semibold text-primary mb-2">{draft.complete ? 'Take complete' : 'Recovered take'}</p><h3 className="text-2xl font-bold">{draft.complete ? 'Listen. Reflect. Keep growing.' : 'Review your recovered audio.'}</h3><p className="text-sm text-muted-foreground mt-2">Replay your speech before sending it for feedback.</p></div>
                <div className="p-5 rounded-2xl bg-background/60 border border-border/50 space-y-4"><div className="flex justify-between items-center"><span className="font-semibold flex items-center gap-2"><Mic className="w-4 h-4 text-primary" /> Your recording</span><span className="font-mono text-lg tabular-nums">{formatTime(draft.duration)}</span></div>{draft.url ? <audio key={draft.url} controls preload="metadata" src={draft.url} aria-label="Replay your recorded speech" className="w-full h-10" /> : <p className="text-sm text-muted-foreground">{draftOverLimit ? 'Replay is unavailable in this browser. Record again to make a shorter take.' : 'Replay is unavailable in this browser. You can still analyze your recording.'}</p>}</div>
                {deliveryMetrics && <div className="grid grid-cols-3 gap-3 text-center"><div className="rounded-xl bg-primary/5 p-3"><p className="text-lg font-bold">{deliveryMetrics.speakingSeconds.toFixed(1)}s</p><p className="text-xs text-muted-foreground">Speaking time</p></div><div className="rounded-xl bg-primary/5 p-3"><p className="text-lg font-bold">{deliveryMetrics.pauseCount}</p><p className="text-xs text-muted-foreground">Pauses ≥0.5s</p></div><div className="rounded-xl bg-primary/5 p-3"><p className="text-lg font-bold">{deliveryMetrics.longestPause.toFixed(1)}s</p><p className="text-xs text-muted-foreground">Longest pause</p></div></div>}
                {deliveryMetrics && <p className="text-xs text-muted-foreground -mt-3">{deliveryMetrics.pauseDetection?.method === 'ambient-rms-p90-2s-v1' ? 'Pause detection was locally calibrated with Sound Check.' : 'Pause detection used the standard local setting.'} Delivery estimates are descriptive and do not affect AI grading.</p>}
                {deliveryMetrics?.pitch && <div className="rounded-xl border border-border/50 bg-background/40 p-4"><h4 className="text-sm font-semibold">Sampled pitch estimates</h4><div className="mt-3 grid grid-cols-3 gap-3 text-center"><div><p className="font-bold">{deliveryMetrics.pitch.medianHz.toFixed(0)} Hz</p><p className="text-xs text-muted-foreground">Median estimate</p></div><div><p className="font-bold">{deliveryMetrics.pitch.lowHz.toFixed(0)}-{deliveryMetrics.pitch.highHz.toFixed(0)} Hz</p><p className="text-xs text-muted-foreground">10th-90th percentile</p></div><div><p className="font-bold">{deliveryMetrics.pitch.variationSemitones.toFixed(1)} st</p><p className="text-xs text-muted-foreground">Pitch variation</p></div></div><p className="mt-3 text-xs text-muted-foreground">YIN-style estimates from {deliveryMetrics.pitch.sampleCount} sampled voiced frames ({deliveryMetrics.pitch.analyzedSeconds.toFixed(1)} frame-seconds). They do not assess emotion, confidence, or a voice condition.</p>{deliveryMetrics.vocalStability && <p className="mt-2 text-xs text-muted-foreground">Adjacent-frame stability ({deliveryMetrics.vocalStability.sampleCount} pairs): jitter-style period change {deliveryMetrics.vocalStability.estimatedJitterPercent.toFixed(1)}%, shimmer-style amplitude change {deliveryMetrics.vocalStability.estimatedShimmerPercent.toFixed(1)}%. These are recording estimates, not clinical measurements.</p>}</div>}
                {draft.visualPresenceMetrics && <div className="rounded-xl border border-border/50 bg-background/40 p-4"><h4 className="text-sm font-semibold">Local visual-presence estimates</h4><div className="mt-3 grid grid-cols-2 gap-3 text-center sm:grid-cols-4"><div><p className="font-bold">{draft.visualPresenceMetrics.facePresencePercent.toFixed(0)}%</p><p className="text-xs text-muted-foreground">Face present</p></div><div><p className="font-bold">{draft.visualPresenceMetrics.gazeSampleCount ? `${draft.visualPresenceMetrics.estimatedCameraGazePercent.toFixed(0)}%` : 'Not enough data'}</p><p className="text-xs text-muted-foreground">Estimated camera gaze</p></div><div><p className="font-bold">{draft.visualPresenceMetrics.faceSampleCount ? `${draft.visualPresenceMetrics.estimatedFramingPercent.toFixed(0)}%` : 'Not enough data'}</p><p className="text-xs text-muted-foreground">Estimated framing</p></div><div><p className="font-bold">{draft.visualPresenceMetrics.stabilitySampleCount ? `${draft.visualPresenceMetrics.estimatedHeadStabilityPercent.toFixed(0)}%` : 'Not enough data'}</p><p className="text-xs text-muted-foreground">Estimated head stability</p></div></div><p className="mt-3 text-xs text-muted-foreground">Computed locally from {draft.visualPresenceMetrics.sampleCount} bounded samples over about {draft.visualPresenceMetrics.analyzedDurationSeconds.toFixed(1)} seconds. Camera gaze is only an estimate, not proof of eye contact. No video or landmarks were saved.</p></div>}
                {draft.bodyLanguageMetrics && <div className="rounded-xl border border-border/50 bg-background/40 p-4"><h4 className="text-sm font-semibold">Local body language estimates</h4><div className="mt-3 grid grid-cols-2 gap-3 text-center sm:grid-cols-4"><div><p className="font-bold">{draft.bodyLanguageMetrics.openHandPercent.toFixed(0)}%</p><p className="text-xs text-muted-foreground">Open hand</p></div><div><p className="font-bold">{draft.bodyLanguageMetrics.fidgetingPercent.toFixed(0)}%</p><p className="text-xs text-muted-foreground">Fidgeting</p></div><div><p className="font-bold">{draft.bodyLanguageMetrics.armsCrossedPercent.toFixed(0)}%</p><p className="text-xs text-muted-foreground">Arms crossed</p></div><div><p className="font-bold">{draft.bodyLanguageMetrics.slouchingPercent.toFixed(0)}%</p><p className="text-xs text-muted-foreground">Slouching</p></div></div><p className="mt-3 text-xs text-muted-foreground">Computed locally from {draft.bodyLanguageMetrics.poseSampleCount} pose samples. Pose and hand landmarks are processed on-device; no video is saved.</p></div>}
                <div><div className="flex justify-between items-center mb-2"><h4 className="text-sm font-semibold">Transcript preview</h4><span className="text-xs text-muted-foreground">{wordCount ? `${wordCount} words` : 'Available after analysis'}</span></div><p className="max-h-36 overflow-y-auto rounded-xl border border-border/50 bg-background/40 p-4 text-sm text-muted-foreground leading-relaxed">{draft.transcript || 'Your browser did not provide a live transcript. Your audio will be transcribed during analysis.'}</p></div>
                {analysisError && <div role="alert" className="rounded-xl p-4 bg-destructive/10 border border-destructive/20 text-sm flex items-start gap-2"><AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-destructive" /><span>{analysisError}</span></div>}
                {draft.duration < 5 && !analysisError && <p className="text-sm text-muted-foreground">This take is under 5 seconds. Record again to give the coach enough speech to analyze.</p>}
                <div className="flex flex-col sm:flex-row gap-3"><Button onClick={submitSession} size="lg" disabled={busy || draft.duration < 5 || !draft.blob.size || draftOverLimit} className="flex-1 font-semibold shadow-lg shadow-primary/15">{busy ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> {uploadProgress?.phase === 'uploading' ? `Uploading${uploadProgress.percent === null ? '…' : ` ${uploadProgress.percent}%`}` : uploadProgress?.phase === 'analyzing' ? 'Analyzing speech…' : 'Preparing audio…'}</> : <>{analysisError && !draftOverLimit ? 'Retry analysis' : 'Analyze speech'}<ArrowRight className="h-4 w-4 ml-2" /></>}</Button><Button onClick={() => confirmDiscard()} size="lg" variant="outline" disabled={busy}><RotateCcw className="h-4 w-4 mr-2" /> Record again</Button></div>
                {busy && <div role="status" className="space-y-2"><p className="text-xs text-center text-muted-foreground">{uploadProgress?.phase === 'uploading' ? 'Uploading your recording. You can retry this take if the connection drops.' : uploadProgress?.phase === 'analyzing' ? 'Upload complete. Preparing your transcript and coaching feedback…' : 'Preparing your recording for upload…'}</p>{uploadProgress?.phase === 'uploading' && uploadProgress.percent !== null && <div role="progressbar" aria-label="Recording upload" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadProgress.percent} className="h-1.5 rounded-full bg-primary/10 overflow-hidden"><div className="h-full bg-primary transition-[width]" style={{ width: `${uploadProgress.percent}%` }} /></div>}</div>}
              </div>
            ) : isPreparing ? (
              <motion.div initial={false} animate={{ opacity: 1, scale: 1 }} className="text-center py-6">
                <div className="h-40 w-40 rounded-full border-[8px] border-primary/15 bg-primary/5 flex flex-col items-center justify-center mx-auto mb-7"><span className="text-6xl font-extrabold tabular-nums text-primary">{countdown}</span><span className="text-xs text-muted-foreground mt-2">seconds to prepare</span></div>
                <h3 className="text-2xl font-bold mb-2">Collect your thoughts.</h3><p className="text-sm text-muted-foreground max-w-sm mx-auto mb-7">Choose your opening sentence and one example. You can start whenever you feel ready.</p>
                {audioInputs.length > 1 && <label className="mb-4 block text-left text-xs text-muted-foreground max-w-sm mx-auto"><span className="mb-1 block font-medium">Microphone</span><select aria-label="Microphone" className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm" value={selectedInputId} onChange={e => setSelectedInputId(e.target.value)} disabled={isStarting || busy}>{audioInputs.map((device, index) => <option key={device.deviceId || `mic-${index}`} value={device.deviceId}>{formatAudioInputLabel(device.label, index)}</option>)}</select></label>}
                {deviceError && <p role="alert" className="mb-4 text-sm text-destructive max-w-sm mx-auto">{deviceError}</p>}
                <Button size="lg" onClick={requestRecording} disabled={isStarting || busy} className="px-8 font-semibold"><Mic className="h-4 w-4 mr-2" /> Start recording</Button><p className="mt-4 text-xs text-muted-foreground">Microphone and any selected camera access are requested only after you continue past the privacy dialog.</p>
                {micPermission === 'denied' && <p className="mt-2 text-xs text-muted-foreground max-w-sm mx-auto">Microphone access is currently blocked. Allow it in your browser site settings, then press Start recording again.</p>}
              </motion.div>
            ) : (
              <div className="flex flex-col items-center text-center py-3">
                <h3 className="text-sm font-semibold text-muted-foreground mb-4">{isRecording ? 'You have the floor' : isStarting ? 'Connecting microphone' : isProcessing ? 'Saving your take' : 'Ready for your take'}</h3>
                <div className="text-6xl font-mono font-extrabold tabular-nums tracking-tight">{formatTime(duration)}</div><p className="text-sm text-muted-foreground mt-3 mb-5">{isRecording ? 'Keep going. One clear thought at a time.' : 'Press start and speak naturally.'}</p>
                <div className="w-full h-28 rounded-2xl bg-background/60 border border-border/50 overflow-hidden relative mb-5"><canvas ref={canvasRef} width={600} height={112} className="w-full h-full" aria-label="Microphone audio waveform" />{!isRecording && <div className="absolute inset-0 flex items-center justify-center gap-1.5" aria-hidden="true">{[12, 20, 28, 16, 32, 22, 14, 26, 36, 18, 24, 12].map((height, index) => <span key={index} className="w-1.5 rounded-full bg-primary/25" style={{ height }} />)}</div>}</div>
                <section aria-labelledby="live-pacing-heading" className="mb-5 w-full rounded-xl border border-border/50 bg-background/40 p-4 text-left">
                  <h4 id="live-pacing-heading" className="text-sm font-semibold">Live pacing <span className="ml-1 text-xs font-normal text-muted-foreground">15-second rolling estimate</span></h4>
                  <p role="status" aria-live="polite" className={`mt-2 text-sm ${livePacingBand?.className || 'text-muted-foreground'}`}>{speechRecognitionStatus === 'unavailable' ? 'Live pacing is unavailable in this browser. Audio recording is unaffected.' : !isRecording ? 'Live pacing starts with your recording.' : livePacingBand ? livePacingBand.label : 'Waiting for enough recognized speech to estimate pace…'}</p>
                  <p className="mt-2 text-xs text-muted-foreground">This rolling estimate uses up to the latest 15 seconds of browser-recognized speech.</p>
                  <p className="mt-2 text-xs text-muted-foreground">Too slow: under 110 WPM. Near target: 110-119 or 151-165. Target: 120-150. Too fast: over 165.</p>
                </section>
                {(isRecording || isStarting || recordedBytes > 0) && <section aria-labelledby="recording-size-heading" className="w-full mb-5 text-left"><div className="mb-2 flex items-center justify-between gap-3 text-xs"><h4 id="recording-size-heading" className="font-semibold">Recording size</h4><span className="text-muted-foreground">{sizeProgress.ariaValueText}</span></div><div role="progressbar" aria-label="Recording size" aria-valuemin={sizeProgress.ariaValueMin} aria-valuemax={sizeProgress.ariaValueMax} aria-valuenow={sizeProgress.ariaValueNow} aria-valuetext={sizeProgress.ariaValueText} className="h-2 overflow-hidden rounded-full bg-muted"><div className={`h-full transition-[width,background-color] ${sizeProgress.indicatorClassName}`} style={{ width: `${sizeProgress.percent}%` }} /></div></section>}
                <section role="region" aria-labelledby="live-transcript-heading" aria-live="off" aria-atomic="false" className="w-full mb-6 text-left"><h4 id="live-transcript-heading" className="mb-2 text-sm font-semibold">Live transcript</h4><div tabIndex={0} className="max-h-32 overflow-y-auto rounded-lg border border-border/40 bg-background/30 p-3 text-sm text-muted-foreground leading-relaxed">{transcript || (isRecording ? 'Your live transcript will appear here when supported.' : 'Your recording is not uploaded for analysis until you choose Analyze.')}</div></section>
                {isRecording ? <Button size="lg" variant="destructive" onClick={stopRecording} className="rounded-full px-7 font-semibold"><Square className="w-4 h-4 mr-2 fill-current" /> Stop recording</Button> : <Button size="lg" onClick={requestRecording} disabled={isStarting || busy} className="rounded-full px-7 font-semibold">{isStarting || busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Mic className="h-4 w-4 mr-2" />}{isStarting ? 'Connecting…' : busy ? 'Saving…' : 'Start recording'}</Button>}
                <p className="text-xs text-muted-foreground mt-4">{isRecording ? `${wordCount} words captured · Recording stops automatically at ${maxRecordingMinutes} minutes or 25 MiB.` : `Speak for at least 5 seconds. Recording stops automatically at ${maxRecordingMinutes} minutes or 25 MiB.`}</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
