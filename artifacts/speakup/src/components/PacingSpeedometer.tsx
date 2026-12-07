import React from "react";
import { Activity, Clock } from "lucide-react";
import { cn } from "@/lib/utils";

type PacingSpeedometerProps = {
  wpm: number | null;
  targetMin?: number;
  targetMax?: number;
};

const ZONES = [
  { label: "Too slow", max: 110, color: "text-amber-600 dark:text-amber-400", bg: "bg-amber-500/10 dark:bg-amber-900/20" },
  { label: "Target", min: 110, max: 150, color: "text-emerald-600 dark:text-emerald-400", bg: "bg-emerald-500/10 dark:bg-emerald-900/20" },
  { label: "Too fast", min: 150, color: "text-rose-600 dark:text-rose-400", bg: "bg-rose-500/10 dark:bg-rose-900/20" },
] as const;

export function PacingSpeedometer({ wpm, targetMin = 120, targetMax = 150 }: PacingSpeedometerProps) {
  const zone = wpm === null ? null : (
    wpm < targetMin ? ZONES[0] : wpm > targetMax ? ZONES[2] : ZONES[1]
  );
  const pct = wpm === null ? 0 : Math.min(100, Math.max(0, ((wpm - 60) / 160) * 100));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <Clock className="h-3 w-3" /> Live pacing
        </div>
        {wpm === null ? (
          <span className="text-xs font-mono text-muted-foreground">--</span>
        ) : (
          <span className={cn("font-mono text-lg font-bold tabular-nums", zone?.color)}>
            {wpm} wpm
          </span>
        )}
      </div>
      <div className="w-full h-2 rounded-full bg-muted/50 overflow-hidden border border-border">
        <div
          className={cn("h-full transition-all duration-500 ease-out", zone?.bg)}
          style={{ width: `${pct}%` }}
        />
      </div>
      {zone && (
        <p className={cn("text-xs font-medium", zone.color)}>
          {zone.label} ({targetMin}–{targetMax} wpm target)
        </p>
      )}
    </div>
  );
}
