import React from "react";
import { Mic } from "lucide-react";
import { cn } from "@/lib/utils";

type EnergyMeterProps = {
  volume: number | null;
  threshold?: number;
};

export function EnergyMeter({ volume, threshold = 0.02 }: EnergyMeterProps) {
  const pct = volume === null ? 0 : Math.min(100, Math.max(0, (volume / 0.5) * 100));
  const low = volume !== null && volume < threshold;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <Mic className={cn("h-3 w-3", low ? "text-rose-500" : "text-muted-foreground")} /> Speaking energy
        </div>
        {volume === null ? (
          <span className="text-xs font-mono text-muted-foreground">--</span>
        ) : (
          <span className="text-xs font-mono font-bold tabular-nums">{round(volume * 100)}%</span>
        )}
      </div>
      <div className="w-full h-2 rounded-full bg-muted/50 overflow-hidden border border-border">
        <div
          className={cn(
            "h-full transition-all duration-200 ease-out",
            low ? "bg-rose-500/60" : "bg-primary/60",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      {volume !== null && low && (
        <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
          Volume low — speak up
        </p>
      )}
    </div>
  );
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
