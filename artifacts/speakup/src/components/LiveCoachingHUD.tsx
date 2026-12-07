import React, { useCallback, useRef, useState } from "react";
import { LiveFeedbackEngine, DEFAULT_LIVE_FEEDBACK_CONFIG, type LiveCue } from "@/lib/live-feedback";
import { FillerFlash } from "./FillerFlash";
import { PacingSpeedometer } from "./PacingSpeedometer";
import { EnergyMeter } from "./EnergyMeter";

type LiveCoachingHUDProps = {
  stream: MediaStream | null;
  enabled?: boolean;
};

export function LiveCoachingHUD({ stream, enabled = true }: LiveCoachingHUDProps) {
  const [cues, setCues] = useState<{
    filler: { word?: string; message: string } | null;
    pacing: { wpm?: number; level?: string; message: string } | null;
    energy: { volume?: number; level?: string; message: string } | null;
  }>({ filler: null, pacing: null, energy: null });
  const engineRef = useRef<LiveFeedbackEngine | null>(null);
  const startedRef = useRef(false);

  const handleCue = useCallback((cue: LiveCue) => {
    if (cue.kind === "filler") {
      setCues((prev) => ({ ...prev, filler: { word: cue.word, message: cue.message } }));
      setTimeout(() => setCues((p) => ({ ...p, filler: null })), 3000);
    } else if (cue.kind === "pacing") {
      setCues((prev) => ({ ...prev, pacing: { wpm: cue.wpm, level: cue.level, message: cue.message } }));
    } else if (cue.kind === "energy") {
      setCues((prev) => ({ ...prev, energy: { volume: cue.volume, level: cue.level, message: cue.message } }));
    }
  }, []);

  React.useEffect(() => {
    if (!enabled || !stream) {
      if (engineRef.current) {
        engineRef.current.stop();
        engineRef.current = null;
      }
      startedRef.current = false;
      return;
    }
    if (!engineRef.current) {
      const engine = new LiveFeedbackEngine(handleCue, DEFAULT_LIVE_FEEDBACK_CONFIG);
      engineRef.current = engine;
    }
    if (!startedRef.current) {
      engineRef.current!.start(stream);
      engineRef.current!.startSession();
      startedRef.current = true;
    }
    return () => {
      if (engineRef.current) {
        engineRef.current.stop();
        engineRef.current = null;
      }
      startedRef.current = false;
    };
  }, [enabled, stream, handleCue]);

  if (!enabled || !stream) return null;

  return (
    <div className="absolute top-4 right-4 z-40 flex flex-col gap-3 w-72 pointer-events-none">
      <FillerFlash cue={cues.filler} onDismiss={() => setCues((p) => ({ ...p, filler: null }))} />
      <div className="pointer-events-auto bg-card/90 backdrop-blur border border-border rounded-xl p-4 shadow-lg">
        <PacingSpeedometer wpm={cues.pacing?.wpm ?? null} />
        <EnergyMeter volume={cues.energy?.volume ?? null} />
        {cues.pacing?.message && (
          <p className="text-xs text-muted-foreground">{cues.pacing.message}</p>
        )}
      </div>
    </div>
  );
}
