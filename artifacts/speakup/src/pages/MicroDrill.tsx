import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@workspace/auth-web";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Play, Timer, Check, RefreshCw } from "lucide-react";
import { toast } from "sonner";

type Drill = {
  id: string;
  skill: string;
  title: string;
  description: string;
  durationSeconds: number;
  targetConstraint?: string;
  exampleTopic?: string;
};

export default function MicroDrill() {
  const { user } = useAuth();
  const [drills, setDrills] = useState<Drill[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeDrill, setActiveDrill] = useState<Drill | null>(null);
  const [timeLeft, setTimeLeft] = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [reflection, setReflection] = useState("");
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef<number | null>(null);

  const loadDrills = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const res = await fetch("/api/learning/micro-drills", {
        credentials: "include",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error("Unable to load drills.");
      const data = await res.json();
      setDrills(data.drills ?? []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to load drills.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadDrills();
  }, [loadDrills]);

  useEffect(() => {
    if (!isRunning || !startTimeRef.current) return;
    timerRef.current = setInterval(() => {
      const startTime = startTimeRef.current;
      if (!startTime) return;
      const elapsed = Math.floor((Date.now() - startTime) / 1000);
      const remaining = Math.max(0, activeDrill!.durationSeconds - elapsed);
      setTimeLeft(remaining);
      if (remaining === 0) {
        setIsRunning(false);
        if (timerRef.current) clearInterval(timerRef.current);
        toast.success("Drill complete. Add your reflection below.");
      }
    }, 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isRunning, activeDrill]);

  const startDrill = (drill: Drill) => {
    setActiveDrill(drill);
    setTimeLeft(drill.durationSeconds);
    setIsRunning(true);
    setReflection("");
    startTimeRef.current = Date.now();
  };

  const stopDrill = () => {
    setIsRunning(false);
    if (timerRef.current) clearInterval(timerRef.current);
    setActiveDrill(null);
    setTimeLeft(0);
  };

  const saveCompletion = async () => {
    if (!activeDrill || !user) return;
    if (!reflection.trim() || reflection.trim().length < 10) {
      toast.error("Please write a reflection of at least 10 characters.");
      return;
    }
    const elapsed = activeDrill.durationSeconds - timeLeft;
    try {
      const res = await fetch("/api/learning/completions", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          exerciseKey: `micro-drill:${activeDrill.id}`,
          reflection: reflection.trim(),
          elapsedSeconds: Math.max(1, elapsed),
          durationSeconds: activeDrill.durationSeconds,
          selfReviewed: true,
        }),
      });
      if (!res.ok) throw new Error("Unable to save completion.");
      toast.success("Drill saved to your coaching history.");
      stopDrill();
      setReflection("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save drill.");
    }
  };

  const formatTime = (seconds: number) =>
    `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;

  if (loading) return <div className="mx-auto max-w-xl p-8 text-center">Loading drills…</div>;

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6 md:p-8">
      <div>
        <h1 className="text-fluid-page-title font-bold">Weakness Workouts</h1>
        <p className="text-muted-foreground">
          Targeted 30–60 second drills for your lowest-scoring skill. Complete the timer and self-review to save.
        </p>
      </div>

      {drills.length === 0 && (
        <Card>
          <CardContent className="p-8 text-center">
            <p className="text-muted-foreground">No weakness drills available yet. Record a few sessions first so we can identify your focus skill.</p>
          </CardContent>
        </Card>
      )}

      {drills.length > 0 && !activeDrill && (
        <div className="space-y-3">
          <p className="text-sm font-semibold text-muted-foreground">Focus skill: {drills[0]?.skill}</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {drills.map((drill) => (
              <Card key={drill.id} className="hover:border-primary/40 cursor-pointer transition-colors">
                <CardContent className="p-5">
                  <h3 className="font-semibold">{drill.title}</h3>
                  <p className="text-sm text-muted-foreground mt-1">{drill.description}</p>
                  <p className="mt-2 text-xs text-muted-foreground">{drill.targetConstraint}</p>
                  <p className="mt-2 text-xs font-medium">~{formatTime(drill.durationSeconds)}</p>
                  <Button
                    size="sm"
                    onClick={() => startDrill(drill)}
                    className="mt-3 w-full"
                  >
                    <Play className="mr-2 h-4 w-4" /> Start drill
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {activeDrill && (
        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="p-6">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="font-bold">{activeDrill.title}</h2>
                <p className="text-sm text-muted-foreground">{activeDrill.skill} · {formatTime(activeDrill.durationSeconds)}</p>
                {activeDrill.targetConstraint && (
                  <p className="text-xs text-primary/70 mt-1">{activeDrill.targetConstraint}</p>
                )}
              </div>
              <div className="text-4xl font-mono font-bold tabular-nums">{formatTime(timeLeft)}</div>
            </div>
            <p className="text-sm leading-relaxed mb-6">{activeDrill.description}</p>
            {activeDrill.exampleTopic && (
              <p className="text-xs text-muted-foreground italic mb-4">Topic: {activeDrill.exampleTopic}</p>
            )}
            <div className="flex items-center justify-between">
              <Button
                onClick={() => (isRunning ? stopDrill() : startDrill(activeDrill!))}
                disabled={!isRunning && timeLeft === activeDrill.durationSeconds && false}
                variant={isRunning ? "destructive" : "default"}
                className="flex-1"
              >
                {isRunning ? <><Timer className="mr-2 h-4 w-4" /> Stop</> : <><Play className="mr-2 h-4 w-4" /> Start</>}
              </Button>
              <Button variant="outline" size="sm" onClick={() => loadDrills()}>
                <RefreshCw className="mr-2 h-4 w-4" /> New drills
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {activeDrill && timeLeft === 0 && !isRunning && (
        <Card>
          <CardContent className="p-6">
            <h3 className="font-semibold mb-3">Reflection</h3>
            <p className="text-sm text-muted-foreground mb-3">What did you notice? What will you try differently next time?</p>
            <textarea
              value={reflection}
              onChange={(e) => setReflection(e.target.value)}
              rows={4}
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm focus-visible:ring-1 focus-visible:ring-ring"
              placeholder="Write at least 10 characters…"
            ></textarea>
            <div className="mt-4 flex justify-between">
              <Button variant="outline" onClick={startDrill.bind(null, activeDrill)}>
                Retry drill
              </Button>
              <Button onClick={saveCompletion} className="flex-1">
                <Check className="mr-2 h-4 w-4" /> Save reflection
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
