import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import {
  ArrowRight,
  CalendarDays,
  Check,
  Clock3,
  Flag,
  Loader2,
  Route,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

type SprintItem = {
  id: string;
  day: number;
  order: number;
  taskKind: "drill" | "recording" | "reflection";
  title: string;
  goal: string;
  prompt: string;
  durationMinutes: number;
  durationGuidance: string;
  mode: string;
};

type SprintCatalog = {
  id: string;
  version: string;
  title: string;
  summary: string;
  outcome: string;
  items: SprintItem[];
};

type SprintEnrollment = {
  id: string;
  programId: string;
  catalogVersion: string;
  status: "active" | "completed" | "abandoned";
  program: SprintCatalog;
  startedAt: string;
  completedAt: string | null;
  abandonedAt: string | null;
  completions: Array<{
    itemId: string;
    item: SprintItem;
    completedAt: string;
  }>;
};

type ProgramsResponse = {
  catalogs: SprintCatalog[];
  enrollments: SprintEnrollment[];
};

async function programRequest<T>(path = "", init?: RequestInit): Promise<T> {
  const response = await fetch(`${import.meta.env.BASE_URL}api/programs${path}`, {
    credentials: "same-origin",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
  } & T;
  if (!response.ok)
    throw new Error(body.error || "Your program could not be updated.");
  return body;
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function Programs() {
  const [, navigate] = useLocation();
  const query = useQuery({
    queryKey: ["programs"],
    queryFn: () => programRequest<ProgramsResponse>(),
  });
  const [busy, setBusy] = useState("");
  const active = query.data?.enrollments.find(
    (enrollment) => enrollment.status === "active",
  );
  const completedIds = new Set(
    active?.completions.map((completion) => completion.itemId) ?? [],
  );
  const activeItems = [...(active?.program.items ?? [])].sort(
    (left, right) => left.day - right.day || left.order - right.order,
  );
  const currentItem = activeItems.find((item) => !completedIds.has(item.id));
  const progress = activeItems.length
    ? Math.round((completedIds.size / activeItems.length) * 100)
    : 0;

  async function run(key: string, action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(key);
    try {
      await action();
      await query.refetch();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Your program could not be updated.",
      );
    } finally {
      setBusy("");
    }
  }

  function openAssignment(item: SprintItem) {
    try {
      sessionStorage.setItem(
        "speakup_current_topic",
        JSON.stringify({
          title: item.prompt,
          category: "Guided program",
          difficulty: "medium",
          practiceMode: item.mode,
          goal: item.goal,
          tips: [item.goal, item.durationGuidance],
        }),
      );
      sessionStorage.setItem("speakup_practice_mode", item.mode);
      sessionStorage.setItem("speakup_practice_goal", item.goal);
      sessionStorage.removeItem("speakup_retry_session");
      navigate("/record");
    } catch {
      toast.error("Browser storage is unavailable. Keep this assignment open while you practise.");
    }
  }

  if (query.isLoading)
    return (
      <div
        role="status"
        className="flex min-h-[60dvh] items-center justify-center gap-3"
      >
        <Loader2 className="h-6 w-6 animate-spin text-primary motion-reduce:animate-none" />
        Opening your program field guide...
      </div>
    );

  if (query.isError || !query.data)
    return (
      <div className="mx-auto flex min-h-[60dvh] max-w-xl items-center p-6 text-center">
        <Card className="w-full shadow-none">
          <CardContent className="p-8">
            <h1 className="text-2xl font-bold">Programs could not be loaded</h1>
            <p className="my-4 text-sm text-muted-foreground">
              Your saved progress is still safe. Check your connection and try
              again.
            </p>
            <Button onClick={() => void query.refetch()}>Try again</Button>
          </CardContent>
        </Card>
      </div>
    );

  return (
    <div className="mx-auto max-w-7xl space-y-10 p-5 md:p-8">
      <header className="relative overflow-hidden rounded-[2rem] border border-primary/20 bg-foreground px-6 py-9 text-background shadow-xl md:px-10 md:py-12">
        <div className="absolute -right-16 -top-24 h-64 w-64 rounded-full border-[36px] border-primary/25" />
        <div className="absolute bottom-0 right-1/4 h-24 w-px rotate-12 bg-background/20" />
        <div className="relative max-w-3xl">
          <div className="mb-5 flex items-center gap-3 font-mono text-xs uppercase tracking-[0.25em] text-primary">
            <Route className="h-4 w-4" /> Five-day field guides
          </div>
          <h1 className="text-fluid-page-title font-bold tracking-tight">
            One focused skill. Five deliberate reps.
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-background/70 md:text-lg">
            Choose a short sprint, follow the sequence, and leave with a speaking
            behavior you can use under pressure.
          </p>
        </div>
      </header>

      {active ? (
        <section aria-labelledby="active-program" className="space-y-6">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.22em] text-primary">
                In the field
              </p>
              <h2 id="active-program" className="mt-2 text-3xl font-bold">
                {active.program.title}
              </h2>
              <p className="mt-2 max-w-2xl text-muted-foreground">
                {active.program.outcome}
              </p>
            </div>
            <Button
              variant="outline"
              disabled={Boolean(busy)}
              onClick={() => {
                if (
                  window.confirm(
                    "Abandon this sprint? Completed days stay in your history.",
                  )
                )
                  void run(`abandon:${active.id}`, () =>
                    programRequest(`/${active.id}/abandon`, {
                      method: "POST",
                      body: "{}",
                    }),
                  );
              }}
            >
              {busy === `abandon:${active.id}` ? "Saving..." : "Abandon sprint"}
            </Button>
          </div>

          <div className="grid gap-5 rounded-3xl border bg-card p-5 shadow-sm md:grid-cols-[220px_1fr] md:p-7">
            <div className="flex flex-col justify-between rounded-2xl bg-primary/10 p-5">
              <div>
                <p className="text-sm font-semibold text-primary">Field progress</p>
                <p className="mt-2 text-5xl font-bold tracking-tighter">
                  {completedIds.size}
                  <span className="text-lg font-medium text-muted-foreground">
                    /{activeItems.length}
                  </span>
                </p>
              </div>
              <div className="mt-6">
                <div
                  role="progressbar"
                  aria-label="Program progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                  className="h-2 overflow-hidden rounded-full bg-background"
                >
                  <div
                    className="h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Started {formatDate(active.startedAt)}
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-2xl border border-dashed p-5">
              <Flag className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <div>
                <p className="font-semibold">
                  {currentItem
                    ? `Day ${currentItem.day} is ready`
                    : "Sprint complete"}
                </p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {currentItem
                    ? currentItem.goal
                    : "You completed every field assignment. Your sprint is now in history."}
                </p>
                <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                  Completion is self-reported. Recording and Roleplay do not
                  automatically verify sprint tasks yet.
                </p>
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            {activeItems.map((item) => {
              const complete = completedIds.has(item.id);
              const current = currentItem?.id === item.id;
              return (
                <article
                  key={item.id}
                  className={`flex min-h-80 flex-col rounded-3xl border p-5 transition-colors motion-reduce:transition-none ${
                    current
                      ? "border-primary bg-primary/5 shadow-lg shadow-primary/5"
                      : complete
                        ? "border-emerald-600/30 bg-emerald-600/5"
                        : "bg-card opacity-70"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold uppercase tracking-widest">
                      Day {item.day}
                    </span>
                    {complete ? (
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600 text-white">
                        <Check className="h-4 w-4" />
                      </span>
                    ) : (
                      <Badge variant={current ? "default" : "outline"}>
                        {current ? "Current" : "Locked"}
                      </Badge>
                    )}
                  </div>
                  <h3 className="mt-6 text-xl font-bold leading-tight">
                    {item.title}
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                    {item.prompt}
                  </p>
                  <div className="mt-5 space-y-2 border-t pt-4 text-xs text-muted-foreground">
                    <p className="flex items-start gap-2">
                      <Clock3 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      {item.durationGuidance}
                    </p>
                    <p className="capitalize">
                      {item.taskKind} / {item.mode} mode
                    </p>
                  </div>
                  <div className="mt-auto space-y-2 pt-5">
                    {current ? (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          className="w-full"
                          disabled={Boolean(busy)}
                          onClick={() => openAssignment(item)}
                        >
                          Practise in studio
                        </Button>
                        <Button
                          className="w-full"
                          disabled={Boolean(busy)}
                          onClick={() =>
                            void run(`complete:${item.id}`, () =>
                              programRequest(
                                `/${active.id}/items/${item.id}/complete`,
                                { method: "POST", body: "{}" },
                              ),
                            )
                          }
                        >
                          {busy === `complete:${item.id}`
                            ? "Saving..."
                            : "Mark complete"}
                        </Button>
                      </>
                    ) : complete ? (
                      <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                        Completed
                      </p>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        Finish the prior day first.
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : (
        <section aria-labelledby="choose-program" className="space-y-5">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.22em] text-primary">
              Choose your assignment
            </p>
            <h2 id="choose-program" className="mt-2 text-3xl font-bold">
              Three routes to sharper speaking
            </h2>
          </div>
          {query.data.catalogs.length ? (
            <div className="grid gap-5 lg:grid-cols-3">
              {query.data.catalogs.map((catalog, index) => (
                <article
                  key={`${catalog.id}:${catalog.version}`}
                  className="group flex flex-col overflow-hidden rounded-3xl border bg-card"
                >
                  <div className="flex items-center justify-between border-b bg-secondary/40 p-5">
                    <span className="font-mono text-4xl font-bold text-primary/40">
                      0{index + 1}
                    </span>
                    <Badge variant="outline">5 days / v{catalog.version}</Badge>
                  </div>
                  <div className="flex flex-1 flex-col p-6">
                    <h3 className="text-2xl font-bold">{catalog.title}</h3>
                    <p className="mt-3 leading-relaxed text-muted-foreground">
                      {catalog.summary}
                    </p>
                    <div className="my-6 rounded-2xl border border-dashed p-4 text-sm">
                      <span className="font-semibold">Finish line: </span>
                      {catalog.outcome}
                    </div>
                    <ol className="mb-7 space-y-2 text-sm text-muted-foreground">
                      {catalog.items.map((item) => (
                        <li key={item.id} className="flex gap-3">
                          <span className="font-mono text-primary">
                            {String(item.day).padStart(2, "0")}
                          </span>
                          <span>{item.title}</span>
                        </li>
                      ))}
                    </ol>
                    <Button
                      className="mt-auto w-full"
                      disabled={Boolean(busy)}
                      onClick={() =>
                        void run(`start:${catalog.id}`, () =>
                          programRequest(`/${catalog.id}/start`, {
                            method: "POST",
                            body: JSON.stringify({ version: catalog.version }),
                          }),
                        )
                      }
                    >
                      {busy === `start:${catalog.id}` ? "Starting..." : "Start this sprint"}
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Card className="border-dashed shadow-none">
              <CardContent className="p-10 text-center">
                <CalendarDays className="mx-auto h-8 w-8 text-muted-foreground" />
                <h3 className="mt-4 text-xl font-semibold">No programs are published</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  Use your coaching plan while the next field guides are prepared.
                </p>
                <Button asChild variant="outline" className="mt-5">
                  <Link href="/coaching">Open coaching</Link>
                </Button>
              </CardContent>
            </Card>
          )}
        </section>
      )}

      <section aria-labelledby="program-history" className="space-y-4 border-t pt-8">
        <h2 id="program-history" className="text-2xl font-bold">
          Sprint history
        </h2>
        {query.data.enrollments.filter((item) => item.status !== "active").length ? (
          <div className="grid gap-3 md:grid-cols-2">
            {query.data.enrollments
              .filter((item) => item.status !== "active")
              .map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-4 rounded-2xl border bg-card p-5"
                >
                  <div>
                    <p className="font-semibold">{item.program.title}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {item.completions.length}/{item.program.items.length} days / Started {formatDate(item.startedAt)}
                    </p>
                  </div>
                  <Badge variant={item.status === "completed" ? "default" : "secondary"}>
                    {item.status}
                  </Badge>
                </div>
              ))}
          </div>
        ) : (
          <p className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">
            Completed and abandoned sprints will appear here. Your first field
            guide is ready whenever you are.
          </p>
        )}
      </section>
    </div>
  );
}
