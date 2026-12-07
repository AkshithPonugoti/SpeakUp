import { useEffect, useState } from "react";
import {
  useLearning,
  useSaveLearning,
  type LearningContext as Context,
} from "@/lib/learning-client";
import { Button } from "@/components/ui/button";
const empty: Context = {
  audience: "",
  jobRole: "",
  purpose: "",
  timeLimitSeconds: null,
};
export default function LearningContext() {
  const query = useLearning(),
    save = useSaveLearning(),
    [context, setContext] = useState<Context>(empty),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  useEffect(() => {
    if (query.data?.context) setContext(query.data.context);
  }, [query.data?.context]);
  async function persist(value: Context) {
    setBusy(true);
    setMessage("");
    try {
      await save.context(value);
      setContext(value);
      setMessage("Context saved to your account.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not save context.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-xl border bg-card p-4">
      <summary className="cursor-pointer font-semibold focus-visible:outline-2 focus-visible:outline-primary">
        Your speaking context
        {query.data?.context?.purpose ? ` · ${query.data.context.purpose}` : ""}
      </summary>
      <div className="mt-4 space-y-3">
        <p className="text-sm text-muted-foreground">
          Tailor prompts to your audience and purpose. These preferences are
          saved across devices.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {(["audience", "jobRole", "purpose"] as const).map((key) => (
            <label key={key} className="space-y-1 text-sm">
              {key === "jobRole"
                ? "Job role"
                : key === "audience"
                  ? "Audience"
                  : "Purpose"}
              <input
                className="block w-full rounded-lg border bg-background p-2"
                maxLength={key === "purpose" ? 300 : 160}
                value={context[key]}
                onChange={(e) =>
                  setContext({ ...context, [key]: e.target.value })
                }
              />
            </label>
          ))}
          <label className="space-y-1 text-sm">
            Time limit
            <select
              aria-label="Time limit"
              className="block w-full rounded-lg border bg-background p-2"
              value={context.timeLimitSeconds ?? ""}
              onChange={(e) =>
                setContext({
                  ...context,
                  timeLimitSeconds: e.target.value
                    ? Number(e.target.value)
                    : null,
                })
              }
            >
              <option value="">No time limit</option>
              {[30, 60, 90, 120, 180, 300].map((n) => (
                <option key={n} value={n}>
                  {n} seconds
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={busy || query.isLoading || query.isError}
            onClick={() => persist(context)}
          >
            {busy ? "Saving…" : "Save context"}
          </Button>
          <Button
            variant="outline"
            disabled={busy || query.isLoading || query.isError}
            onClick={() => persist(empty)}
          >
            Clear context
          </Button>
        </div>
        {query.isError ? (
          <p role="alert">
            Your saved context could not load.{" "}
            <button className="underline" onClick={() => query.refetch()}>
              Retry
            </button>
          </p>
        ) : (
          <p role="status" className="text-sm">
            {message}
          </p>
        )}
      </div>
    </details>
  );
}
