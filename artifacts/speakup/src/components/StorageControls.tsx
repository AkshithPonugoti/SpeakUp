import { useEffect, useRef, useState, type FormEvent } from "react";
import { practiceModes } from "@/lib/learning-client";
import { skillNames } from "@/lib/report-tools";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

type Preview = {
  affectedCount: number;
  recordings: { id: number; topic: string; createdAt: string }[];
  truncated: boolean;
};
type ExportFilters = {
  from: string;
  to: string;
  mode: string;
  skill: string;
};
type ExportFormat = "json" | "csv";
type PendingAction = "retention" | "export" | null;

const emptyFilters: ExportFilters = { from: "", to: "", mode: "", skill: "" };
const titleCase = (value: string) => value[0].toUpperCase() + value.slice(1);

async function request<T>(
  url: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api/account/${url}`, {
    method,
    credentials: "same-origin",
    signal,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data: { error?: string } & T;
  try {
    data = (await response.json()) as { error?: string } & T;
  } catch {
    throw new Error("Unable to manage your saved data.");
  }
  if (!response.ok)
    throw new Error(data.error || "Unable to manage your saved data.");
  return data;
}

function exportFilename(filters: ExportFilters, format: ExportFormat): string {
  const parts = [
    filters.from && `from-${filters.from}`,
    filters.to && `to-${filters.to}`,
    filters.mode && `mode-${filters.mode}`,
    filters.skill && `skill-${filters.skill}`,
  ].filter(Boolean);
  return parts.length
    ? `speakup-account-data-${parts.join("-")}.${format}`
    : `speakup-account-data.${format}`;
}

function attachmentFilename(header: string | null, fallback: string): string {
  let candidate: string | undefined;
  const encoded = header?.match(/filename\*\s*=\s*UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try {
      candidate = decodeURIComponent(encoded.trim());
    } catch {
      candidate = undefined;
    }
  }
  if (!candidate) {
    const quoted = header?.match(/filename\s*=\s*"((?:\\.|[^"])*)"/i)?.[1];
    candidate = quoted?.replace(/\\(["\\])/g, "$1")
      ?? header?.match(/filename\s*=\s*([^;\s]+)/i)?.[1];
  }
  const extension = fallback.slice(fallback.lastIndexOf(".")).toLowerCase();
  if (
    !candidate
    || candidate.length > 180
    || candidate !== candidate.trim()
    || candidate === "."
    || candidate === ".."
    || candidate.endsWith(".")
    || /[<>:"/\\|?*\u0000-\u001f\u007f]/u.test(candidate)
    || !candidate.toLowerCase().endsWith(extension)
  ) return fallback;
  return candidate;
}

async function exportResponseError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error) return body.error;
  } catch {
    // The server may have failed before it could produce its normal JSON error.
  }
  return "Unable to export your Practice data.";
}

export default function StorageControls() {
  const [days, setDays] = useState(0);
  const [savedDays, setSavedDays] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState<PendingAction>(null);
  const pendingRef = useRef<PendingAction>(null);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [filters, setFilters] = useState<ExportFilters>(emptyFilters);

  useEffect(() => {
    const controller = new AbortController();
    request<{ retentionDays: number }>(
      "retention",
      "GET",
      undefined,
      controller.signal,
    )
      .then((data) => {
        setDays(data.retentionDays);
        setSavedDays(data.retentionDays);
        setLoaded(true);
      })
      .catch((caught) => {
        if ((caught as { name?: string }).name !== "AbortError")
          setError(
            caught instanceof Error
              ? caught.message
              : "Unable to load your storage settings.",
          );
      });
    return () => controller.abort();
  }, []);

  async function action(kind: Exclude<PendingAction, null>, run: () => Promise<void>) {
    if (pendingRef.current) return;
    pendingRef.current = kind;
    setPending(kind);
    setError("");
    setMessage("");
    try {
      await run();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to manage your data.",
      );
    } finally {
      pendingRef.current = null;
      setPending(null);
    }
  }

  function previewAudio() {
    void action("retention", async () => {
      setPreview(
        await request<Preview>("retention/preview", "POST", {
          retentionDays: days,
        }),
      );
      setConfirmed(false);
    });
  }

  function save() {
    void action("retention", async () => {
      const result = await request<{ message: string }>("retention", "PATCH", {
        retentionDays: days,
        confirmed,
      });
      setSavedDays(days);
      setMessage(result.message);
    });
  }

  function cleanup() {
    void action("retention", async () => {
      const result = await request<{ removed: number; cleanupPending: boolean }>(
        "retention/cleanup",
        "POST",
        { confirmed },
      );
      setMessage(
        `${result.removed} expired recordings removed. Practice reports remain available.${result.cleanupPending ? " Some files could not be removed; cleanup will retry." : ""}`,
      );
      setPreview(null);
      setConfirmed(false);
    });
  }

  function submitJson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    download("json");
  }

  function download(format: ExportFormat) {
    if (filters.from && filters.to && filters.from > filters.to) {
      setError("From date must be on or before to date.");
      setMessage("");
      return;
    }
    void action("export", async () => {
      const selectedFilters = filters;
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(selectedFilters))
        if (value) query.set(key, value);
      const endpoint = format === "csv" ? "export.csv" : "export";
      const response = await fetch(
        `/api/account/${endpoint}${query.size ? `?${query.toString()}` : ""}`,
        { credentials: "same-origin" },
      );
      if (!response.ok) throw new Error(await exportResponseError(response));
      const blob = await response.blob();
      const fallback = exportFilename(selectedFilters, format);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = attachmentFilename(
        response.headers.get("Content-Disposition"),
        fallback,
      );
      link.hidden = true;
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setMessage(
        format === "csv"
          ? "Your filtered Practice CSV was downloaded. It contains transcript excerpts and scores; store it privately."
          : "Your Practice data export was downloaded. Store it privately; it may include transcripts and reports.",
      );
    });
  }

  const hasFilters = Object.values(filters).some(Boolean);
  const invalidRange = Boolean(
    filters.from && filters.to && filters.from > filters.to,
  );

  return (
    <Card className="border-border/50 bg-card/80">
      <CardHeader>
        <CardTitle>
          <h2>Practice recordings and data</h2>
        </CardTitle>
        <CardDescription>
          Keep Practice reports while choosing how long original audio is stored.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <section aria-labelledby="recording-retention-heading" className="space-y-4">
          <div>
            <h3 id="recording-retention-heading" className="font-semibold">
              Recording retention
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Choose when original Practice audio should be removed.
            </p>
          </div>
          <fieldset disabled={pending !== null || !loaded} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="recording-retention">Keep recordings</Label>
              <select
                id="recording-retention"
                value={days}
                onChange={(event) => {
                  setDays(Number(event.target.value));
                  setPreview(null);
                  setConfirmed(false);
                }}
                className="w-full rounded-md border border-input bg-background p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value={0}>Until I delete them</option>
                <option value={30}>30 days</option>
                <option value={90}>90 days</option>
              </select>
            </div>
            <p className="text-sm text-muted-foreground">
              Automatic cleanup runs while this server is online. Removed audio
              cannot be played again; your transcripts, Practice reports, and
              scores remain.
            </p>
            <Button type="button" variant="outline" onClick={previewAudio}>
              Preview affected recordings
            </Button>
            {preview && (
              <div className="space-y-3 rounded-xl border border-border p-4">
                <p role="status" className="text-sm font-medium">
                  {preview.affectedCount} recordings would lose their audio.
                </p>
                {preview.recordings.length > 0 && (
                  <ul className="max-h-44 space-y-2 overflow-auto text-sm">
                    {preview.recordings.map((row) => (
                      <li key={row.id}>
                        {row.topic} · {new Date(row.createdAt).toLocaleDateString()}
                      </li>
                    ))}
                  </ul>
                )}
                {preview.truncated && (
                  <p className="text-sm text-muted-foreground">
                    Showing the first 100 affected recordings.
                  </p>
                )}
                {days !== 0 && (
                  <label className="flex items-start gap-3 text-sm">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(event) => setConfirmed(event.target.checked)}
                      className="mt-1"
                    />
                    I understand expired audio will be permanently removed and
                    Practice reports kept.
                  </label>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                disabled={days !== 0 && (!preview || !confirmed)}
                onClick={save}
              >
                Save retention
              </Button>
              {savedDays !== 0 && savedDays === days && preview && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={!confirmed}
                  onClick={cleanup}
                >
                  Remove expired audio now
                </Button>
              )}
            </div>
          </fieldset>
        </section>

        <section
          aria-labelledby="account-export-heading"
          className="space-y-4 border-t border-border pt-5"
        >
          <div>
            <h3 id="account-export-heading" className="font-semibold">
              Export Practice data
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Filter Practice reports by date, mode, or one of the six rubric
              skills. JSON includes other account records; CSV includes one row
              per matching report with bounded transcript and evidence excerpts.
            </p>
          </div>
          <form
            onSubmit={submitJson}
            aria-busy={pending === "export"}
            className="space-y-4"
          >
            <fieldset disabled={pending !== null} className="space-y-4">
              <legend className="sr-only">Practice data export filters</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="export-from">From date</Label>
                  <input
                    id="export-from"
                    type="date"
                    value={filters.from}
                    max={filters.to || undefined}
                    aria-invalid={invalidRange}
                    aria-describedby={invalidRange ? "export-date-error" : undefined}
                    onChange={(event) =>
                      setFilters((current) => ({
                        ...current,
                        from: event.target.value,
                      }))
                    }
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="export-to">To date</Label>
                  <input
                    id="export-to"
                    type="date"
                    value={filters.to}
                    min={filters.from || undefined}
                    aria-invalid={invalidRange}
                    aria-describedby={invalidRange ? "export-date-error" : undefined}
                    onChange={(event) =>
                      setFilters((current) => ({
                        ...current,
                        to: event.target.value,
                      }))
                    }
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="export-mode">Practice mode</Label>
                  <select
                    id="export-mode"
                    value={filters.mode}
                    onChange={(event) =>
                      setFilters((current) => ({
                        ...current,
                        mode: event.target.value,
                      }))
                    }
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="">All Practice modes</option>
                    {practiceModes.map((mode) => (
                      <option key={mode.id} value={mode.id}>
                        {mode.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="export-skill">Rubric skill</Label>
                  <select
                    id="export-skill"
                    value={filters.skill}
                    onChange={(event) =>
                      setFilters((current) => ({
                        ...current,
                        skill: event.target.value,
                      }))
                    }
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="">All six skills</option>
                    {skillNames.map((skill) => (
                      <option key={skill} value={skill}>
                        {titleCase(skill)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {invalidRange && (
                <p id="export-date-error" role="alert" className="text-sm text-destructive">
                  From date must be on or before to date.
                </p>
              )}
              <div className="flex flex-wrap gap-3">
                <Button
                  type="submit"
                  variant="outline"
                  disabled={invalidRange || pending !== null}
                >
                  Download account JSON
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={invalidRange || pending !== null}
                  onClick={() => download("csv")}
                >
                  Download CSV
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={!hasFilters}
                  onClick={() => {
                    setFilters(emptyFilters);
                    setError("");
                    setMessage("");
                  }}
                >
                  Reset filters
                </Button>
              </div>
            </fieldset>
          </form>
        </section>

        {pending && (
          <p role="status" className="text-sm text-muted-foreground">
            {pending === "export"
              ? "Preparing your Practice data export…"
              : "Updating your saved data…"}
          </p>
        )}
        {message && (
          <p role="status" className="rounded-lg bg-primary/5 p-3 text-sm">
            {message}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
