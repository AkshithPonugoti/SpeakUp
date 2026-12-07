import { useEffect, useState } from "react";
import { useAuth } from "@workspace/auth-web";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Link, useLocation } from "wouter";
import { ArrowRight, RotateCcw, Target, ChevronDown, Play } from "lucide-react";
import { toast } from "sonner";

type Weakness = {
  skill: string;
  average: number;
  below70Count: number;
  totalSessions: number;
};

type Exercise = {
  title: string;
  description: string;
  durationSeconds: number;
  targetConstraint?: string;
  exampleTopic?: string;
};

type PersonalCoaching = {
  focusSkill: string;
  previousScore: number;
  currentScore: number;
  improved: boolean;
  coachingFeedback: string;
  suggestedExerciseKey: string;
  suggestedExercise: Exercise;
  sessionsAnalyzed: number;
  communicationGoal?: string | null;
  persistentWeaknesses: Weakness[];
  improvementNotes: string[];
  nextExerciseFocus: string;
};

const SKILLS: { id: string; label: string }[] = [
  { id: "grammar", label: "Grammar" },
  { id: "vocabulary", label: "Vocabulary" },
  { id: "fluency", label: "Fluency" },
  { id: "structure", label: "Structure" },
  { id: "relevance", label: "Relevance" },
  { id: "confidence", label: "Confidence" },
];

function formatTime(seconds: number): string {
  return `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

export default function PersonalCoachPage() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const [data, setData] = useState<PersonalCoaching | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedSkill, setSelectedSkill] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!user) return;
    setLoading(true);
    void fetch("/api/coaching/personal", {
      credentials: "include",
    })
      .then(async (res) => {
        if (!res.ok) throw new Error("Unable to load your coaching assessment.");
        return (await res.json()) as PersonalCoaching;
      })
      .then((assessment) => {
        setData(assessment);
        setSelectedSkill(null);
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : "Unable to load coaching.");
      })
      .finally(() => setLoading(false));
  }, [user]);

  const refresh = async () => {
    if (!user) return;
    setRefreshing(true);
    try {
      const res = await fetch("/api/coaching/personal", {
        credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(selectedSkill ? { focusSkill: selectedSkill } : {}),
      });
      if (!res.ok) throw new Error("Unable to refresh coaching.");
      const assessment = (await res.json()) as PersonalCoaching;
      setData(assessment);
      setSelectedSkill(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to refresh coaching.");
    } finally {
      setRefreshing(false);
    }
  };

  const skillAvg = (skill: string): number | null => {
    if (!data) return null;
    const w = data.persistentWeaknesses.find((x) => x.skill === skill);
    return w ? w.average : null;
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-xl p-8 text-center">
        <div className="flex min-h-64 items-center justify-center gap-3">
          <ArrowRight className="h-6 w-6 animate-spin text-primary" />{" "}
          Building your personal coaching plan…
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-xl p-8 text-center">
        <Card>
          <CardContent className="p-8">
            <h2 className="text-xl font-semibold">No sessions yet</h2>
            <p className="mt-3 text-sm text-muted-foreground">
              Record at least one speech so your personal coach can analyze your
              patterns and suggest a focused micro-exercise.
            </p>
            <Button asChild onClick={() => navigate("/practice")}>
              <ArrowRight className="mr-2 h-4 w-4" /> Record your first session
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const focusSkill = selectedSkill ?? data.focusSkill;
  const focusAvg = skillAvg(focusSkill);
  const isDefault = selectedSkill === null;

  return (
    <div className="mx-auto max-w-6xl space-y-8 p-5 md:p-8">
      <header className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-primary">
            Your Personal Coach
          </p>
          <h1 className="text-fluid-page-title font-bold tracking-tight">
            Coaching that adapts to you
          </h1>
          <p className="mt-3 text-muted-foreground">
            Based on your last {data.sessionsAnalyzed} session{"s"}. Your coach
            identifies persistent weaknesses and assigns a targeted micro-exercise.
          </p>
        </div>
        <Button onClick={refresh} disabled={refreshing}>
          {refreshing ? (
            <>
              <RotateCcw className="mr-2 h-4 w-4 animate-spin" /> Refreshing…
            </>
          ) : (
            <>
              <RotateCcw className="mr-2 h-4 w-4" /> Refresh assessment
            </>
          )}
        </Button>
      </header>

      <Card className="overflow-hidden border-primary/20 bg-primary/5 shadow-none">
        <CardContent className="p-6 md:p-8">
          <p className="mb-4 text-sm text-muted-foreground">
            {data.coachingFeedback}
          </p>
          <div className="flex items-center gap-4 text-sm">
            <Badge variant="outline">
              {data.sessionsAnalyzed} session{data.sessionsAnalyzed === 1 ? "" : "s"} analyzed
            </Badge>
            {data.communicationGoal && (
              <Badge variant="outline">Goal: {data.communicationGoal}</Badge>
            )}
            {data.improved && (
              <Badge variant="default" className="bg-emerald-600/10 text-emerald-700 border-emerald-600/30">
                Improving since last exercise
              </Badge>
            )}
          </div>
          {data.improvementNotes.length > 0 && (
            <div className="mt-4 space-y-2 text-sm text-muted-foreground">
              {data.improvementNotes.map((note, index) => (
                <div key={index} className="flex items-start gap-2">
                  <CheckCircle className="mt-1 h-4 w-4 text-emerald-600 shrink-0" />
                  <p>{note}</p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <section aria-labelledby="focus-heading">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="focus-heading" className="text-xl font-semibold">
              Your focus skill
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              The skill that scored below 70 most often in your recent sessions.
            </p>
          </div>
          <div className="flex gap-2">
            {SKILLS.map((s) => (
              <Button
                key={s.id}
                type="button"
                variant={
                  selectedSkill === s.id || (isDefault && s.id === data.focusSkill)
                    ? "default"
                    : "outline"
                }
                onClick={() => setSelectedSkill(selectedSkill === s.id ? null : s.id)}
                className="text-sm whitespace-nowrap"
              >
                {s.label} {skillAvg(s.id) !== null && <span className="ml-1 font-mono text-xs">{skillAvg(s.id)}/100</span>}
              </Button>
            ))}
          </div>
        </div>

        <div className="grid gap-5 md:grid-cols-4">
          {SKILLS.map((s) => {
            const avg = skillAvg(s.id);
            const inWeaknesses = data.persistentWeaknesses.find((w) => w.skill === s.id);
            const isFocus = s.id === focusSkill;
            return (
              <Card
                key={s.id}
                className={`flex flex-col ${
                  isFocus ? "border-primary bg-primary/5" : "border-border bg-card/40"
                }`}
              >
                <CardContent className="p-5">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-bold uppercase tracking-wider text-primary">
                      {s.label}
                    </span>
                    {inWeaknesses && (
                      <Badge variant="secondary" className="text-xs">
                        {inWeaknesses.below70Count}/{inWeaknesses.totalSessions} below 70
                      </Badge>
                    )}
                  </div>
                  <div className="text-4xl font-bold tabular-nums mb-2">
                    {avg !== null ? avg : "—"}
                    <span className="text-lg font-normal text-muted-foreground">/100</span>
                  </div>
                  {avg !== null && avg < 70 && (
                    <p className="text-xs text-muted-foreground">
                      Below 70 in {inWeaknesses?.below70Count ?? 0} of{" "}
                      {inWeaknesses?.totalSessions ?? 0} sessions
                    </p>
                  )}
                  {isFocus && (
                    <p className="mt-3 text-sm text-muted-foreground">
                      {data.nextExerciseFocus}
                    </p>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="exercise-heading">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="exercise-heading" className="text-xl font-semibold">
              Your next micro-exercise
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              A 2–3 minute targeted drill for {focusSkill}. Complete it, then
              record a new session to see if your score moves.
            </p>
          </div>
        </div>

        <Card className="border-primary/20 bg-primary/5 shadow-none">
          <CardContent className="p-6 md:p-8">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-xl font-bold">{data.suggestedExercise.title}</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                  {data.suggestedExercise.description}
                </p>
                {data.suggestedExercise.targetConstraint && (
                  <p className="mt-3 text-xs font-semibold text-primary/70">
                    Constraint: {data.suggestedExercise.targetConstraint}
                  </p>
                )}
                {data.suggestedExercise.exampleTopic && (
                  <p className="mt-2 text-xs text-muted-foreground italic">
                    Suggested topic: {data.suggestedExercise.exampleTopic}
                  </p>
                )}
                <p className="mt-4 text-sm text-muted-foreground">
                  Duration: ~{formatTime(data.suggestedExercise.durationSeconds)}
                </p>
              </div>
              <Badge variant="outline">
                {focusSkill.charAt(0).toUpperCase() + focusSkill.slice(1)}
              </Badge>
            </div>
            <div className="mt-6 flex gap-3">
              <Button
                asChild
                onClick={() => {
                  try {
                    sessionStorage.setItem(
                      "speakup_current_topic",
                      JSON.stringify({
                        title: data.suggestedExercise.exampleTopic || `Practise ${focusSkill}`,
                        category: "General",
                        difficulty: "medium",
                        tips: [data.suggestedExercise.targetConstraint || ""],
                        goal: data.nextExerciseFocus,
                        practiceMode: "general",
                      }),
                    );
                    sessionStorage.removeItem("speakup_retry_session");
                    navigate("/record");
                  } catch {
                    toast.error("Could not prepare the recording prompt.");
                  }
                }}
                className="flex-1"
              >
                <Play className="mr-2 h-4 w-4" /> Record a session for this
              </Button>
              <Button variant="outline" size="sm" onClick={refresh}>
                <RotateCcw className="mr-2 h-4 w-4" /> New assessment
              </Button>
            </div>
          </CardContent>
        </Card>
      </section>

      {data.persistentWeaknesses.length > 1 && (
        <section aria-labelledby="weaknesses-heading">
          <h2 id="weaknesses-heading" className="text-xl font-semibold mb-4">
            Other skills to watch
          </h2>
          <div className="grid gap-3 sm:grid-cols-3">
            {data.persistentWeaknesses
              .filter((w) => w.skill !== focusSkill)
              .map((w) => (
                <Card key={w.skill} className="border-border bg-card/40">
                  <CardContent className="p-5">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-semibold capitalize">
                        {w.skill}
                      </span>
                      <Badge variant="secondary" className="text-xs">
                        {w.average}/100
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Below 70 in {w.below70Count} of {w.totalSessions} sessions
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSelectedSkill(w.skill)}
                      className="mt-3 w-full"
                    >
                      Focus on {w.skill}
                    </Button>
                  </CardContent>
                </Card>
              ))}
          </div>
        </section>
      )}
    </div>
  );
}

function CheckCircle({ className }: { className: string }) {
  return (
    <svg
      className={className}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2}
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M5 13l4 4L19 7"
      />
    </svg>
  );
}
