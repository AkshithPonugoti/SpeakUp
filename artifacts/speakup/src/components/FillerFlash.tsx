import React, { useCallback } from "react";
import { AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

type FillerFlashProps = {
  cue: { word?: string; message: string } | null;
  onDismiss: () => void;
};

export function FillerFlash({ cue, onDismiss }: FillerFlashProps) {
  if (!cue) return null;
  const handleDismiss = useCallback(() => onDismiss(), [onDismiss]);
  return (
    <div
      role="alert"
      aria-live="polite"
      className={cn(
        "fixed top-24 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium shadow-lg animate-in fade-in slide-in-from-top-2 duration-300 motion-reduce:animate-none",
        cue.word ? "bg-amber-50/90 border-amber-200 text-amber-900 dark:bg-amber-900/50 dark:border-amber-700 dark:text-amber-100" : "bg-rose-50/90 border-rose-200 text-rose-900 dark:bg-rose-900/50 dark:border-rose-700 dark:text-rose-100",
      )}
    >
      <AlertCircle className="h-4 w-4" />
      <span>{cue.word ? `Filler: "${cue.word}"` : cue.message}</span>
      <button
        type="button"
        onClick={handleDismiss}
        className="ml-2 p-1 -mr-1 text-current opacity-60 hover:opacity-100"
        aria-label="Dismiss"
      >
        <span className="sr-only">Dismiss</span>
        <span className="block w-4 h-4"><span className="sr-only">✕</span></span>
      </button>
    </div>
  );
}
