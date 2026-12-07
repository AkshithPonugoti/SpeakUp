import { useState } from "react";
import { useLearning, useSaveLearning } from "@/lib/learning-client";
export default function AdaptiveTarget({
  mode,
  onLevel,
}: {
  mode: string;
  onLevel?: (level: string) => void;
}) {
  const query = useLearning(),
    save = useSaveLearning(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const item = query.data?.adaptive?.find((s) => s.mode === mode);
  if (!item) return null;
  return (
    <section
      className="rounded-xl border bg-primary/5 p-4 space-y-3"
      aria-label="Adaptive practice target"
    >
      <p className="font-semibold">Your {mode} target</p>
      <p className="text-sm">
        {item.target}
        {query.data?.context?.timeLimitSeconds
          ? ` Aim to finish within ${query.data.context.timeLimitSeconds} seconds; observed duration is measured separately from content feedback.`
          : ""}
      </p>
      <p className="text-xs text-muted-foreground">
        {item.baselineReady
          ? `${item.sampleCount} eligible sessions · ${item.successfulSteps} successful steps · recommended ${item.recommendedLevel}`
          : `Baseline: ${item.baselineSampleCount}/3 eligible sessions`}
      </p>
      <label className="block text-sm">
        Practice level
        <select
          aria-label="Practice level"
          disabled={busy}
          className="mt-1 block w-full sm:w-auto rounded-lg border bg-background p-2"
          value={item.overrideLevel ?? ""}
          onChange={async (e) => {
            const value = e.target.value;
            setBusy(true);
            setError("");
            try {
              await save.progression(mode, value || null);
              onLevel?.(value || item.recommendedLevel);
            } catch (err) {
              setError(
                err instanceof Error ? err.message : "Could not save level",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <option value="">
            Follow recommendation ({item.recommendedLevel})
          </option>
          {["easy", "medium", "hard"].map((level) => (
            <option key={level} value={level}>
              {level} (your choice)
            </option>
          ))}
        </select>
      </label>
      <details>
        <summary className="text-xs cursor-pointer">
          How progression works
        </summary>
        <p className="mt-2 text-xs text-muted-foreground">{item.rule}</p>
      </details>
      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
