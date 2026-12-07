import type { RefObject } from 'react';
import { Camera, CameraOff, Loader2, ShieldCheck } from 'lucide-react';
import type { VisualPresenceStatus } from '@/hooks/use-visual-presence';
import type { VisualPresenceCue, VisualPresenceMetrics } from '@/lib/visual-presence';

type Props = {
  videoRef: RefObject<HTMLVideoElement | null>;
  enabled: boolean;
  recording: boolean;
  disabled?: boolean;
  status: VisualPresenceStatus;
  error?: string;
  metrics?: VisualPresenceMetrics;
  cue?: VisualPresenceCue;
  onToggle: () => void;
};

export function VisualPresenceCamera({ videoRef, enabled, recording, disabled, status, error, metrics, cue, onToggle }: Props) {
  const statusText = !enabled
    ? 'Camera off'
    : status === 'loading'
      ? 'Loading the local camera model…'
      : status === 'analyzing'
        ? `Local estimates active${metrics?.sampleCount ? ` · ${metrics.sampleCount} samples` : ''}`
        : status === 'unavailable'
          ? error || 'Camera estimates unavailable. Audio continues normally.'
          : recording
            ? 'Waiting for the local camera model…'
            : 'Camera will start with your recording.';

  return (
    <section aria-labelledby="visual-presence-heading" className="w-full rounded-xl border border-border/60 bg-background/40 p-4 text-left">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 id="visual-presence-heading" className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-primary" /> Optional visual presence</h4>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted-foreground">Camera frames stay in this browser. Video is never recorded, uploaded, or stored. If you analyze this take, only bounded aggregate face-presence, camera-gaze, framing, and head-stability estimates are saved.</p>
        </div>
        <button type="button" aria-pressed={enabled} aria-label={enabled ? 'Turn off local camera estimates' : 'Turn on local camera estimates'} disabled={disabled} onClick={onToggle} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50">
          {status === 'loading' && enabled ? <Loader2 className="h-4 w-4 animate-spin" /> : enabled ? <Camera className="h-4 w-4" /> : <CameraOff className="h-4 w-4" />}
          {enabled ? 'Camera on' : 'Camera off'}
        </button>
      </div>
      <div className={enabled && recording ? 'relative mt-3 overflow-hidden rounded-lg border border-border/50 bg-black' : 'hidden'}>
        <video ref={videoRef} muted playsInline autoPlay aria-label="Private local camera preview" className="aspect-video w-full scale-x-[-1] object-cover" />
        {status === 'analyzing' && cue && <div role="status" aria-live="polite" aria-atomic="true" className="pointer-events-none absolute inset-x-3 bottom-3 rounded-lg border border-amber-300/70 bg-amber-50/95 px-3 py-2 text-center text-xs font-semibold text-amber-900 shadow-sm dark:border-amber-700/70 dark:bg-amber-950/90 dark:text-amber-100">{cue === 'recenter' ? 'Recenter yourself in the frame.' : 'Look toward the camera lens.'}</div>}
      </div>
      <p role="status" aria-live="polite" className={`mt-2 text-xs ${status === 'unavailable' && enabled ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground'}`}>{statusText}</p>
    </section>
  );
}
