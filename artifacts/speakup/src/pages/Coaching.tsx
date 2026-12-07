import React, { useEffect, useState } from "react";
import LearningContext from "@/components/LearningContext";
import AdaptiveTarget from "@/components/AdaptiveTarget";
import {
  useGetRecommendations,
  type PracticeExercise,
} from "@workspace/api-client-react";
import { useAuth } from "@workspace/auth-web";
import { Link, useLocation } from "wouter";
import {
  ArrowUpRight,
  Check,
  Clock,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Target,
} from "lucide-react";
import { toast } from "sonner";
import { useLearning, useSaveLearning } from "@/lib/learning-client";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  canCompleteExercise,
  emptyTimer,
  exerciseKey,
  exerciseTopic,
  formatSeconds,
  pauseTimer,
  readCompletions,
  timerElapsed,
  type CompletedExercises,
  type ExerciseCompletion,
} from "@/lib/report-tools";

const checklist = [
  "I followed the exercise instructions.",
  "I noticed one thing to improve next time.",
  "I can describe what I will try in my next recording.",
];

function ExerciseRunner({
  exercise,
  onComplete,
  onRecord,
}: {
  exercise: PracticeExercise;
  onComplete: (
    completion: ExerciseCompletion,
    elapsedSeconds: number,
    durationSeconds: number,
  ) => Promise<boolean>;
  onRecord: () => void;
}) {
  const durationMs =
    (Number.isFinite(exercise.duration) && exercise.duration > 0
      ? exercise.duration
      : 1) * 60000;
  const [timer, setTimer] = useState(emptyTimer);
  const [now, setNow] = useState(Date.now());
  const [reflection, setReflection] = useState("");
  const [checked, setChecked] = useState(checklist.map(() => false));
  const [completed, setCompleted] = useState(false);
  const [saving, setSaving] = useState(false);
  const elapsed = timerElapsed(timer, now, durationMs);
  const finished = elapsed >= durationMs;
  useEffect(() => {
    if (timer.startedAt === null) return;
    const interval = window.setInterval(() => {
      const currentTime = Date.now();
      setNow(currentTime);
      if (timerElapsed(timer, currentTime, durationMs) >= durationMs)
        setTimer(pauseTimer(timer, currentTime, durationMs));
    }, 250);
    return () => window.clearInterval(interval);
  }, [timer, durationMs]);
  const reset = () => {
    setTimer(emptyTimer);
    setNow(Date.now());
    setReflection("");
    setChecked(checklist.map(() => false));
    setCompleted(false);
  };
  const save = async () => {
    if (saving) return;
    if (
      !canCompleteExercise(
        timerElapsed(timer, Date.now(), durationMs),
        durationMs,
        reflection,
        checked,
      )
    )
      return;
    setSaving(true);
    try {
      if (
        await onComplete(
          {
            completedAt: new Date().toISOString(),
            reflection: reflection.trim(),
            checklist: checklist.filter((_, index) => checked[index]),
          },
          Math.ceil(elapsed / 1000),
          Math.ceil(durationMs / 1000),
        )
      )
        setCompleted(true);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle className="pr-5 text-2xl">{exercise.title}</DialogTitle>
        <DialogDescription className="pt-2 leading-relaxed">
          {exercise.description}
        </DialogDescription>
      </DialogHeader>
      <div className="rounded-2xl bg-primary/5 p-6 text-center">
        <p className="text-xs font-bold uppercase tracking-widest text-primary">
          {completed
            ? "Practice saved"
            : finished
              ? "Time for a self-review"
              : timer.startedAt !== null
                ? "Practice in progress"
                : timer.elapsedMs
                  ? "Paused"
                  : "Ready when you are"}
        </p>
        <p
          role="timer"
          aria-label="Practice time remaining"
          className="my-4 font-mono text-6xl font-semibold tracking-tight"
        >
          {formatSeconds((durationMs - elapsed) / 1000)}
        </p>
        <div
          role="progressbar"
          aria-label="Exercise progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round((elapsed / durationMs) * 100)}
          aria-valuetext={`${formatSeconds(elapsed / 1000)} of ${formatSeconds(durationMs / 1000)} completed`}
          className="mb-5 h-1.5 overflow-hidden rounded-full bg-secondary"
        >
          <div
            className="h-full bg-primary"
            style={{ width: `${(elapsed / durationMs) * 100}%` }}
          />
        </div>
        <div className="flex justify-center gap-3">
          {!finished && (
            <Button
              onClick={() => {
                const currentTime = Date.now();
                setNow(currentTime);
                setTimer(
                  timer.startedAt !== null
                    ? pauseTimer(timer, currentTime, durationMs)
                    : { ...timer, startedAt: currentTime },
                );
              }}
            >
              {timer.startedAt !== null ? (
                <Pause className="mr-2 h-4 w-4" />
              ) : (
                <Play className="mr-2 h-4 w-4" />
              )}
              {timer.startedAt !== null
                ? "Pause"
                : timer.elapsedMs
                  ? "Resume"
                  : "Start timer"}
            </Button>
          )}
          <Button variant="outline" onClick={reset} disabled={saving}>
            <RotateCcw className="mr-2 h-4 w-4" /> Reset
          </Button>
        </div>
      </div>
      <p aria-live="polite" className="text-sm text-muted-foreground">
        {finished
          ? "Practice time complete. Reflect on your delivery below."
          : "Practice aloud until the timer ends. Closing this exercise resets the timer."}
      </p>
      <fieldset
        disabled={!finished || completed || saving}
        className="space-y-3 disabled:opacity-60"
      >
        <legend className="mb-3 text-sm font-semibold">
          Your self-review checklist
        </legend>
        {checklist.map((label, index) => (
          <label
            key={label}
            className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed"
          >
            <input
              type="checkbox"
              checked={checked[index]}
              onChange={(event) =>
                setChecked((values) =>
                  values.map((value, item) =>
                    item === index ? event.target.checked : value,
                  ),
                )
              }
              className="mt-1 h-4 w-4 shrink-0 accent-primary"
            />
            {label}
          </label>
        ))}
      </fieldset>
      <div className="space-y-2">
        <label htmlFor="exercise-reflection" className="text-sm font-semibold">
          What went well, and what will you try next?
        </label>
        <textarea
          id="exercise-reflection"
          disabled={!finished || completed || saving}
          value={reflection}
          onChange={(event) => setReflection(event.target.value)}
          maxLength={2000}
          rows={3}
          placeholder="I kept my main point clear. Next time I’ll pause before my conclusion…"
          className="w-full resize-y rounded-xl border bg-card p-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
        />
        <p className="text-xs text-muted-foreground">
          This is your own reflection. Exercise completion is self-reviewed, not
          AI graded. Saved to your account after confirmation from the server.
          Write at least 10 characters.
        </p>
      </div>
      {completed ? (
        <div
          role="status"
          className="rounded-xl border border-emerald-600/40 bg-emerald-600/10 p-4 dark:border-emerald-400/40 dark:bg-emerald-950/60"
        >
          <p className="font-semibold text-emerald-700 dark:text-emerald-400">
            Your practice and reflection are saved.
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Bring your next step into a recorded session to receive speech
            feedback.
          </p>
        </div>
      ) : (
        <Button
          onClick={save}
          disabled={
            saving ||
            reflection.trim().length < 10 ||
            !canCompleteExercise(elapsed, durationMs, reflection, checked)
          }
          className="w-full"
        >
          <Check className="mr-2 h-4 w-4" />{" "}
          {saving ? "Saving…" : "Save completed practice"}
        </Button>
      )}
      <Button
        variant="outline"
        onClick={onRecord}
        disabled={saving}
        className="w-full"
      >
        Record a speech for this skill <ArrowUpRight className="ml-2 h-4 w-4" />
      </Button>
    </>
  );
}

export default function Coaching() {
  const query = useGetRecommendations();
  const learning = useLearning();
  const saveLearning = useSaveLearning();
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const [active, setActive] = useState<PracticeExercise | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [saved, setSaved] = useState<{
    userId: string;
    items: CompletedExercises;
  }>({ userId: "", items: {} });
  const userId = user?.id ?? "";
  const storageKey = `speakup_completed_exercises:${userId}`;
  const browserCompletions = saved.userId === userId ? saved.items : {};
  const serverCompletions = learning.data?.completions ?? {};
  const completions = { ...browserCompletions, ...serverCompletions };
  const unsynced = Object.entries(browserCompletions).filter(
    ([key]) => !serverCompletions[key],
  );
  useEffect(() => {
    try {
      setSaved({
        userId,
        items: userId ? readCompletions(localStorage.getItem(storageKey)) : {},
      });
    } catch {
      setSaved({ userId, items: {} });
    }
    setActive(null);
  }, [userId, storageKey]);
  const complete = async (
    completion: ExerciseCompletion,
    elapsedSeconds: number,
    durationSeconds: number,
  ) => {
    if (!active || !userId) {
      toast.error("Sign in to save your exercise.");
      return false;
    }
    try {
      await saveLearning.completion(
        exerciseKey(active),
        completion.reflection,
        elapsedSeconds,
        durationSeconds,
      );
      const items = {
        ...browserCompletions,
        [exerciseKey(active)]: completion,
      };
      try {
        localStorage.setItem(storageKey, JSON.stringify(items));
      } catch {
        /* Account save succeeds without browser storage. */
      }
      setSaved({ userId, items });
      return true;
    } catch {
      toast.error(
        "Could not save your reflection to your account. Your writing is still here; please try again.",
      );
      return false;
    }
  };
  const syncBrowser = async () => {
    setSyncing(true);
    try {
      for (const [key, completion] of unsynced.slice(0, 50)) {
        const parts = JSON.parse(key);
        const durationSeconds = Math.ceil(Number(parts[3]) * 60);
        await saveLearning.completion(
          key,
          completion.reflection,
          durationSeconds,
          durationSeconds,
        );
      }
      toast.success("Browser reflections synced to your account.");
    } catch {
      toast.error(
        "Some reflections could not sync. Your browser copies are preserved.",
      );
    } finally {
      setSyncing(false);
    }
  };
  const record = () => {
    if (!active) return;
    try {
      sessionStorage.setItem(
        "speakup_current_topic",
        JSON.stringify(exerciseTopic(active)),
      );
      sessionStorage.removeItem("speakup_retry_session");
      navigate("/record");
    } catch {
      toast.error(
        "Could not prepare the recording prompt. Please enable browser storage.",
      );
    }
  };
  const focusSkills = learning.data?.plan.focusSkills ?? [];
  const base =
    query.data ??
    (learning.data
      ? {
          focusSkill: "Build your speaking foundations",
          skillSuggestions: [],
          dailyPlan: "Record a speech to begin.",
          weeklyGoal: "Complete three recorded sessions.",
          exercises: [],
        }
      : undefined);
  const data = base
    ? {
        ...base,
        focusSkill: focusSkills.length
          ? focusSkills.map((s) => s.skill).join(" · ")
          : base.focusSkill,
        skillSuggestions:
          learning.data?.plan.nextSteps ?? base.skillSuggestions,
        dailyPlan: learning.data
          ? `Based on your last ${learning.data.plan.basedOnSessions} recorded sessions. Your plan prioritizes skills that repeatedly score below 70. ${learning.data.plan.basedOnSessions < 3 ? "With fewer than 3 sessions, this is a starting point rather than a reliable pattern." : ""}`
          : base.dailyPlan,
        exercises: [
          ...focusSkills.map((s) => s.exercise),
          ...base.exercises.filter(
            (e) => !focusSkills.some((s) => s.skill === e.type),
          ),
        ].slice(0, 6),
      }
    : undefined;
  return (
    <div className="mx-auto max-w-6xl space-y-8 p-5 md:p-8">
      <LearningContext />
      <AdaptiveTarget mode="general" />
      <Button asChild variant="outline">
        <Link href="/roleplay">Resume or start interactive roleplay</Link>
      </Button>
      <header className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-primary">
            Your daily practice
          </p>
          <h1 className="text-fluid-page-title font-bold tracking-tight">
            Small reps. Stronger speaking.
          </h1>
          <p className="mt-3 text-muted-foreground">
            A focused plan to turn your feedback into a habit.
          </p>
        </div>
        <Button asChild variant="outline" className="rounded-full">
          <Link href="/practice">
            Record a session <ArrowUpRight className="ml-2 h-4 w-4" />
          </Link>
        </Button>
      </header>
      {learning.isError && (
        <p role="alert" className="rounded-xl border p-4 text-sm">
          Your account plan couldn’t sync. Exercises are available; try
          reloading your plan.{" "}
          <Button variant="link" onClick={() => learning.refetch()}>
            Retry sync
          </Button>
        </p>
      )}
      {learning.data && unsynced.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-sm">
          <p>
            {unsynced.length} self-reviewed reflections are saved in this
            browser for your account.
          </p>
          <Button variant="outline" disabled={syncing} onClick={syncBrowser}>
            {syncing ? "Syncing…" : "Sync browser reflections"}
          </Button>
        </div>
      )}
      {query.isLoading && !learning.data ? (
        <div
          role="status"
          className="flex min-h-64 items-center justify-center gap-3"
        >
          <Loader2 className="h-6 w-6 animate-spin motion-reduce:animate-none text-primary" />{" "}
          Building your training plan…
        </div>
      ) : !data ? (
        <Card>
          <CardContent className="p-8 text-center">
            <h2 className="text-xl font-semibold">
              Your plan couldn’t be loaded
            </h2>
            <p className="my-3 text-sm text-muted-foreground">
              Please check your connection and try again.
            </p>
            <Button onClick={() => query.refetch()}>Try again</Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card className="overflow-hidden border-primary/20 bg-primary/5 shadow-none">
            <CardContent className="grid gap-8 p-6 md:grid-cols-[1.2fr_1fr] md:p-9">
              <div>
                <Badge className="mb-4 border border-primary/30 bg-primary/10 text-primary hover:bg-primary/10 dark:bg-primary/20 dark:hover:bg-primary/20">
                  Your focus this week
                </Badge>
                <h2 className="text-2xl font-semibold capitalize md:text-3xl">
                  {data.focusSkill || "Build your speaking foundations"}
                </h2>
                <p className="mt-4 max-w-xl leading-relaxed text-muted-foreground">
                  {data.dailyPlan}
                </p>
                <div className="mt-6 flex items-start gap-3 rounded-xl bg-card/80 p-4">
                  <Target className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                  <div>
                    <h3 className="text-sm font-semibold">Weekly goal</h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {learning.data
                        ? `${learning.data.weeklyCompleted} / ${learning.data.weeklyGoal} recorded sessions in the last 7 days. Adjust your goal on the dashboard.`
                        : data.weeklyGoal}
                    </p>
                  </div>
                </div>
              </div>
              <div className="flex flex-col justify-center">
                <h3 className="mb-4 text-xs font-bold uppercase tracking-widest text-muted-foreground">
                  Keep these in mind
                </h3>
                <ul className="space-y-3">
                  {data.skillSuggestions.map((suggestion, index) => (
                    <li
                      key={index}
                      className="flex items-start gap-3 rounded-xl border bg-card p-4 text-sm leading-relaxed"
                    >
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                        {index + 1}
                      </span>
                      {suggestion}
                    </li>
                  ))}
                </ul>
              </div>
            </CardContent>
          </Card>
          {focusSkills.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-3">
              {focusSkills.map((focus) => (
                <div
                  key={focus.skill}
                  className="rounded-xl border bg-card p-4"
                >
                  <h3 className="mb-2 text-sm font-semibold capitalize">
                    {focus.skill} · {focus.average}/100
                  </h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {focus.reason}
                  </p>
                </div>
              ))}
            </div>
          )}
          <section aria-labelledby="exercise-heading">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="exercise-heading" className="text-xl font-semibold">
                  Make time for one small exercise
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Start a timer, practice aloud, then reflect.
                </p>
              </div>
              <span className="text-sm text-muted-foreground">
                {
                  data.exercises.filter(
                    (exercise) => completions[exerciseKey(exercise)],
                  ).length
                }{" "}
                / {data.exercises.length} practiced
              </span>
            </div>
            <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {data.exercises.map((exercise, index) => {
                const completion = completions[exerciseKey(exercise)];
                return (
                  <Card
                    key={exerciseKey(exercise)}
                    className="flex flex-col shadow-none"
                  >
                    <CardHeader>
                      <div className="mb-4 flex items-center justify-between">
                        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary text-sm font-semibold">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Clock className="h-3.5 w-3.5" />
                          {exercise.duration} min
                        </span>
                      </div>
                      <p className="text-xs font-bold uppercase tracking-wider text-primary">
                        {exercise.type}
                      </p>
                      <h3 className="pt-2 text-lg font-semibold leading-snug">
                        {exercise.title}
                      </h3>
                    </CardHeader>
                    <CardContent className="flex flex-1 flex-col">
                      <p className="mb-5 flex-1 text-sm leading-relaxed text-muted-foreground">
                        {exercise.description}
                      </p>
                      {completion && (
                        <details className="mb-4 rounded-lg border border-emerald-600/40 bg-emerald-600/10 p-3 text-sm dark:border-emerald-400/40 dark:bg-emerald-950/60">
                          <summary className="cursor-pointer font-medium text-emerald-700 dark:text-emerald-400">
                            Self-reviewed ·{" "}
                            {new Date(
                              completion.completedAt,
                            ).toLocaleDateString()}
                          </summary>
                          <p className="mt-3 whitespace-pre-wrap break-words rounded-md bg-background/70 p-3 text-foreground">
                            {completion.reflection}
                          </p>
                        </details>
                      )}
                      <Button
                        onClick={() => setActive(exercise)}
                        variant={completion ? "outline" : "default"}
                        className="w-full rounded-full"
                      >
                        <Play className="mr-2 h-4 w-4" />
                        {completion ? "Practice again" : "Begin exercise"}
                      </Button>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
            {!data.exercises.length && (
              <p className="rounded-2xl border bg-card p-6 text-sm text-muted-foreground">
                No exercises are available yet. Record a session to help shape
                your plan.
              </p>
            )}
          </section>
          <div className="flex flex-col justify-between gap-5 rounded-2xl bg-foreground p-6 text-background sm:flex-row sm:items-center">
            <div>
              <h2 className="font-semibold">
                Bring your practice into your next speech
              </h2>
              <p className="mt-2 text-sm opacity-75">
                Your recordings build your feedback. Your self-reviews build
                your awareness.
              </p>
            </div>
            <Button asChild className="shrink-0 rounded-full">
              <Link href="/practice">
                Choose a topic <ArrowUpRight className="ml-2 h-4 w-4" />
              </Link>
            </Button>
          </div>
        </>
      )}
      <Dialog
        open={Boolean(active)}
        onOpenChange={(open) => {
          if (!open) setActive(null);
        }}
      >
        <DialogContent className="max-w-xl motion-reduce:animate-none">
          {active && (
            <ExerciseRunner
              key={`${userId}:${exerciseKey(active)}`}
              exercise={active}
              onComplete={complete}
              onRecord={record}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
