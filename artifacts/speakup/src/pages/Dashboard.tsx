import React, { useState } from "react";
import { useGetDashboard } from "@workspace/api-client-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardDescription,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Flame, Trophy, Clock, Target, PlayCircle, Medal } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
} from "recharts";
import { format } from "date-fns";
import { motion } from "framer-motion";
import { toast } from "sonner";
import {
  practiceModes,
  useLearning,
  useSaveLearning,
} from "@/lib/learning-client";
import { skillNames } from "@/lib/report-tools";
import { DataErrorState } from "@/components/DataErrorState";

function localDayNumber(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
}

export function getActiveStreak(
  currentStreak: number,
  latestSessionAt?: string | Date | null,
  now = new Date(),
) {
  const streak = Math.max(0, Math.floor(currentStreak));
  if (!streak || !latestSessionAt) return 0;
  const latest = new Date(latestSessionAt);
  if (Number.isNaN(latest.getTime())) return 0;
  return localDayNumber(now) - localDayNumber(latest) <= 1 ? streak : 0;
}

export function getStreakMilestoneLabel(currentStreak: number) {
  if (currentStreak >= 30) return "30-Day Streak";
  if (currentStreak >= 7) return "7-Day Streak";
  return `${currentStreak} of 7 streak days`;
}

// Transcripts shorter than this produce noisy filler rates, so they are hidden
// from filler trends instead of being plotted as a misleading zero.
export const FILLER_MIN_WORDS = 30;

export interface ProgressPoint {
  id?: number;
  date: string;
  practiceMode?: string;
  rubricVersion?: string | null;
  duration?: number;
  wordCount?: number;
  fillerPer100Words?: number;
  transcriptSufficient?: boolean;
  scores?: Record<string, number>;
  overall?: number;
  [skill: string]: unknown;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function overallOf(point: ProgressPoint): number | null {
  return finiteNumber(point.overall) ?? finiteNumber(point.scores?.overall);
}

export function isFillerSufficient(point: ProgressPoint): boolean {
  if (point.transcriptSufficient === false) return false;
  const words = finiteNumber(point.wordCount);
  const rate = finiteNumber(point.fillerPer100Words);
  return rate !== null && words !== null && words >= FILLER_MIN_WORDS;
}

export interface PerformanceSummary {
  sessions: number;
  average: number | null;
  best: number | null;
  totalSeconds: number;
  trendDelta: number | null;
  trendSessions: number;
  latestRubricVersion: string | null;
  spansMultipleRubrics: boolean;
}

export function summarizePerformance(
  points: ProgressPoint[],
): PerformanceSummary {
  const overalls = points
    .map(overallOf)
    .filter((value): value is number => value !== null);
  const totalSeconds = points.reduce(
    (sum, point) => sum + (finiteNumber(point.duration) ?? 0),
    0,
  );
  const versions = new Set(
    points.map((point) => (point.rubricVersion ? point.rubricVersion : "legacy")),
  );
  const latestRubricVersion =
    [...points]
      .reverse()
      .map((point) => point.rubricVersion)
      .find((version): version is string => Boolean(version)) ?? null;
  const comparableOveralls = latestRubricVersion
    ? points
        .filter((point) => point.rubricVersion === latestRubricVersion)
        .map(overallOf)
        .filter((value): value is number => value !== null)
    : [];
  let trendDelta: number | null = null;
  if (comparableOveralls.length >= 4) {
    const midpoint = Math.floor(comparableOveralls.length / 2);
    const mean = (values: number[]) =>
      values.reduce((sum, value) => sum + value, 0) / values.length;
    trendDelta = Math.round(
      mean(comparableOveralls.slice(midpoint)) -
        mean(comparableOveralls.slice(0, midpoint)),
    );
  }
  return {
    sessions: points.length,
    average: overalls.length
      ? Math.round(
          overalls.reduce((sum, value) => sum + value, 0) / overalls.length,
        )
      : null,
    best: overalls.length ? Math.max(...overalls) : null,
    totalSeconds,
    trendDelta,
    trendSessions: comparableOveralls.length,
    latestRubricVersion,
    spansMultipleRubrics: versions.size > 1,
  };
}

export interface FillerSummary {
  sufficientCount: number;
  excludedCount: number;
  averagePer100: number | null;
  latestPer100: number | null;
  trendDelta: number | null;
}

export function summarizeFillers(points: ProgressPoint[]): FillerSummary {
  const usable = points.filter(isFillerSufficient);
  const rates = usable
    .map((point) => finiteNumber(point.fillerPer100Words))
    .filter((value): value is number => value !== null);
  let trendDelta: number | null = null;
  if (rates.length >= 4) {
    const midpoint = Math.floor(rates.length / 2);
    const mean = (values: number[]) =>
      values.reduce((sum, value) => sum + value, 0) / values.length;
    trendDelta =
      Math.round(
        (mean(rates.slice(midpoint)) - mean(rates.slice(0, midpoint))) * 10,
      ) / 10;
  }
  return {
    sufficientCount: usable.length,
    excludedCount: points.length - usable.length,
    averagePer100: rates.length
      ? Math.round(
          (rates.reduce((sum, value) => sum + value, 0) / rates.length) * 10,
        ) / 10
      : null,
    latestPer100: rates.length ? rates[rates.length - 1] : null,
    trendDelta,
  };
}

export function formatPracticeTime(totalSeconds: number): string {
  const minutes = Math.round(Math.max(0, totalSeconds) / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

export default function Dashboard() {
  const dashboardQuery = useGetDashboard();
  const dashboard = dashboardQuery.data;
  const activeCurrentStreak = dashboard
    ? Math.max(0, Math.floor(dashboard.currentStreak))
    : 0;

  const stats = dashboard
    ? [
        {
          title: "Total sessions",
          value: dashboard.totalSessions,
          icon: PlayCircle,
          color: "text-blue-500",
          bg: "bg-blue-500/10",
        },
        {
          title: "Current daily streak",
          value: `${activeCurrentStreak} ${activeCurrentStreak === 1 ? "Day" : "Days"}`,
          icon: Flame,
          color: "text-orange-500",
          bg: "bg-orange-500/10",
        },
        {
          title: "Best score",
          value: dashboard.bestScore,
          icon: Trophy,
          color: "text-amber-500",
          bg: "bg-amber-500/10",
        },
        {
          title: "Total practice",
          value: `${Math.round(dashboard.totalMinutes)} Min`,
          icon: Clock,
          color: "text-emerald-500",
          bg: "bg-emerald-500/10",
        },
      ]
    : [];
  const currentLevelXp = dashboard
    ? (dashboard.level - 1) * (dashboard.level - 1) * 100
    : 0;
  const nextLevelXp = dashboard ? dashboard.level * dashboard.level * 100 : 0;
  const levelXpRange = nextLevelXp - currentLevelXp;
  const levelProgress =
    dashboard && levelXpRange > 0
      ? Math.min(
          100,
          Math.max(0, ((dashboard.xp - currentLevelXp) / levelXpRange) * 100),
        )
      : 0;
  const xpEarnedThisLevel = dashboard
    ? Math.min(levelXpRange, Math.max(0, dashboard.xp - currentLevelXp))
    : 0;
  const xpToNextLevel = dashboard
    ? Math.max(0, nextLevelXp - dashboard.xp)
    : 0;

  return (
    <div className="p-6 md:p-8 max-w-7xl mx-auto space-y-8 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-fluid-page-title font-extrabold tracking-tight">
            Practice with purpose. Progress you can hear.
          </h1>
          <p className="text-muted-foreground mt-1">
            Your practice and progress, ready when you are.
          </p>
        </div>
        <Button
          asChild
          size="lg"
          className="font-bold shadow-lg shadow-primary/20"
        >
          <Link href="/practice">
            <Target aria-hidden="true" className="mr-2 w-5 h-5" /> Start a practice
          </Link>
        </Button>
      </div>

      {dashboardQuery.isLoading ? (
        <div
          role="status"
          aria-label="Loading dashboard overview"
          className="space-y-8"
        >
          <div className="dashboard-stats grid grid-cols-2 gap-4 md:grid-cols-4">
            {Array(4)
              .fill(0)
              .map((_, i) => (
                <Skeleton key={i} className="h-32 rounded-xl" />
              ))}
          </div>
          <div className="grid gap-8 md:grid-cols-3">
            <Skeleton className="h-96 md:col-span-2" />
            <div className="space-y-8">
              <Skeleton className="h-44" />
              <Skeleton className="h-64" />
            </div>
          </div>
        </div>
      ) : dashboardQuery.isError || !dashboard ? (
        <DataErrorState
          title="Dashboard couldn't load"
          description="Your practice totals and recent sessions couldn't be retrieved. Check your connection and try again."
          isRetrying={dashboardQuery.isFetching}
          onRetry={() => void dashboardQuery.refetch()}
        />
      ) : (
        <>
          {/* Stats Grid */}
          <div className="dashboard-stats grid grid-cols-2 md:grid-cols-4 gap-4">
            {stats.map((stat, i) => (
              <motion.div
                key={stat.title}
                initial={false}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.1 }}
              >
                <Card className="bg-card/50 backdrop-blur-sm border-border/50 overflow-hidden relative group">
                  <div
                    className={`absolute top-0 right-0 p-4 opacity-20 transition-transform group-hover:scale-110 ${stat.color}`}
                  >
                    <stat.icon
                      aria-hidden="true"
                      className="w-16 h-16 -mr-4 -mt-4"
                    />
                  </div>
                  <CardContent className="p-6">
                    <div
                      className={`w-10 h-10 rounded-lg ${stat.bg} ${stat.color} flex items-center justify-center mb-4`}
                    >
                      <stat.icon aria-hidden="true" className="w-5 h-5" />
                    </div>
                    <p className="text-sm font-medium text-muted-foreground">
                      {stat.title}
                    </p>
                    <p className="text-3xl font-extrabold mt-1">{stat.value}</p>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
          </div>

          <div className="grid md:grid-cols-3 gap-8">
            <LearningProgress
              currentStreak={activeCurrentStreak}
              weeklySessionCount={dashboard.weeklySessionCount}
            />

            {/* Level & Recent */}
            <div className="space-y-8">
              {/* Level Card */}
              <Card className="border-border/50 bg-gradient-to-br from-card/80 to-card border-t-primary/50 relative overflow-hidden">
                <div className="absolute top-0 right-0 -mr-6 -mt-6 opacity-10">
                  <Medal
                    aria-hidden="true"
                    className="w-32 h-32 text-primary"
                  />
                </div>
                <CardContent className="pt-6">
                  <div className="flex items-center gap-4 mb-4">
                    <div className="w-16 h-16 rounded-full border-4 border-primary/20 flex items-center justify-center relative">
                      <div className="absolute inset-0 rounded-full border-4 border-primary border-t-transparent -rotate-45"></div>
                      <span className="text-2xl font-black text-primary">
                        {dashboard.level}
                      </span>
                    </div>
                    <div>
                      <h2 className="text-xl font-bold">
                        Level {dashboard.level}
                      </h2>
                      <p className="text-sm text-muted-foreground">
                        Speaker Rank
                      </p>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm font-medium">
                      <span>
                        {xpEarnedThisLevel} of {levelXpRange} XP
                      </span>
                      <span className="text-muted-foreground">
                        {xpToNextLevel} XP to Level {dashboard.level + 1}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={`Progress to level ${dashboard.level + 1}`}
                      aria-valuemin={currentLevelXp}
                      aria-valuemax={nextLevelXp}
                      aria-valuenow={Math.min(
                        nextLevelXp,
                        Math.max(currentLevelXp, dashboard.xp),
                      )}
                      aria-valuetext={`${xpEarnedThisLevel} of ${levelXpRange} XP earned in Level ${dashboard.level}`}
                      className="h-2 w-full bg-muted rounded-full overflow-hidden"
                    >
                      <div
                        className="h-full bg-primary"
                        style={{ width: `${levelProgress}%` }}
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Recent sessions */}
              <Card className="border-border/50 bg-card/50 backdrop-blur-sm flex-1">
                <CardHeader className="pb-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-semibold leading-none tracking-tight">
                      Recent sessions
                    </h2>
                    <Button
                      variant="link"
                      size="sm"
                      asChild
                      className="text-primary h-auto p-0"
                    >
                      <Link href="/history">View all</Link>
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  {dashboard.recentSessions.length > 0 ? (
                    <div className="space-y-3">
                      {dashboard.recentSessions
                        .slice(0, 3)
                        .map((session, i) => (
                          <Link
                            key={session.id}
                            href={`/analysis/${session.id}`}
                            aria-label={`View analysis for ${session.topic}`}
                          >
                            <motion.div
                              initial={false}
                              animate={{ opacity: 1, x: 0 }}
                              transition={{ delay: i * 0.1 }}
                              className="group flex items-center justify-between p-3 rounded-lg border border-border/40 bg-card hover:border-primary/40 hover:bg-primary/5 transition-all cursor-pointer"
                            >
                              <div className="truncate pr-4">
                                <p className="font-semibold text-sm truncate group-hover:text-primary transition-colors">
                                  {session.topic}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  {format(
                                    new Date(session.createdAt),
                                    "MMM d, yyyy",
                                  )}
                                </p>
                              </div>
                              <div
                                role="img"
                                aria-label={`Overall score ${session.scores.overall} out of 100`}
                                className="flex-shrink-0 flex items-center justify-center w-10 h-10 rounded-full bg-primary/10 text-primary font-bold text-sm"
                              >
                                {session.scores.overall}
                              </div>
                            </motion.div>
                          </Link>
                        ))}
                    </div>
                  ) : (
                    <div className="text-center py-6 text-muted-foreground">
                      <p className="text-sm">No recent sessions.</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function LearningProgress({
  currentStreak,
  weeklySessionCount,
}: {
  currentStreak: number;
  weeklySessionCount?: number;
} = { currentStreak: 0 }) {
  const learning = useLearning();
  const save = useSaveLearning();
  const [period, setPeriod] = useState("month");
  const [mode, setMode] = useState("all");
  const [selected, setSelected] = useState<string[]>([...skillNames]);
  const [draftGoal, setDraftGoal] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  if (learning.isPending) {
    return (
      <section
        aria-label="Learning progress"
        className="space-y-5 md:col-span-2"
      >
        <div
          role="status"
          aria-label="Loading learning progress"
          className="space-y-5"
        >
          <Skeleton className="h-48" />
          <Skeleton className="h-80" />
          <Skeleton className="h-72" />
        </div>
      </section>
    );
  }
  if (learning.isError || !learning.data) {
    return (
      <section aria-label="Learning progress" className="md:col-span-2">
        <DataErrorState
          title="Learning progress couldn't load"
          description="Your weekly goal and skill trends couldn't be retrieved. Check your connection and try again."
          isRetrying={learning.isFetching}
          onRetry={() => void learning.refetch()}
        />
      </section>
    );
  }

  const goal = learning.data.weeklyGoal;
  const completed = weeklySessionCount ?? learning.data.weeklyCompleted;
  const streakMilestone = getStreakMilestoneLabel(currentStreak);
  const cutoff =
    period === "week"
      ? Date.now() - 7 * 86400000
      : period === "month"
        ? Date.now() - 30 * 86400000
        : 0;
  const points: ProgressPoint[] = (learning.data.progress ?? [])
    .filter(
      (p) =>
        Date.parse(p.date) >= cutoff &&
        (mode === "all" || p.practiceMode === mode),
    )
    .map((p) => ({ ...p, ...p.scores }));
  const totalProgress = (learning.data.progress ?? []).length;
  const summary = summarizePerformance(points);
  const filler = summarizeFillers(points);
  const fillerPoints = points.filter(isFillerSufficient);
  const focus = learning.data.plan?.focusSkills?.[0];
  const recommendation = learning.data.plan?.recommendation;
  const rubricLabels = [
    ...new Set(
      points.map((point) =>
        point.rubricVersion
          ? `Rubric ${point.rubricVersion}`
          : "Unversioned (earlier standard)",
      ),
    ),
  ];
  const trendLabel =
    summary.trendDelta !== null
      ? `${summary.trendDelta > 0 ? "+" : summary.trendDelta < 0 ? "−" : ""}${summary.trendDelta} pts`
      : summary.trendSessions > 0
        ? "Needs 4 sessions"
        : "No trend yet";
  const performanceStats = [
    {
      label: "Average score",
      value: summary.average === null ? "—" : `${summary.average}/100`,
    },
    {
      label: "Best score",
      value: summary.best === null ? "—" : `${summary.best}/100`,
    },
    { label: "Recent trend", value: trendLabel },
    {
      label: "Practice time",
      value: summary.totalSeconds ? formatPracticeTime(summary.totalSeconds) : "—",
    },
    { label: "Sessions in period", value: String(summary.sessions) },
  ];
  const colors = [
    "#d66032",
    "#477d88",
    "#678747",
    "#9674b8",
    "#bd8122",
    "#a95574",
  ];
  const saveGoal = async () => {
    const value = draftGoal ?? goal;
    if (!Number.isInteger(value) || value < 1 || value > 14) {
      toast.error("Choose a whole number from 1 to 14.");
      return;
    }
    setSaving(true);
    try {
      await save.goal(value);
      setDraftGoal(null);
      toast.success("Weekly goal saved to your account.");
    } catch {
      toast.error("Your goal couldn’t be saved. Please try again.");
    } finally {
      setSaving(false);
    }
  };
  const renderChart = (data: ProgressPoint[], showFiller = false) => (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart
        data={data}
        margin={{ top: 12, right: 18, left: -20, bottom: 4 }}
      >
        <CartesianGrid
          strokeDasharray="3 3"
          stroke="hsl(var(--border))"
          vertical={false}
        />
        <XAxis
          dataKey="date"
          tickFormatter={(date) => format(new Date(date), "MMM d")}
          tickLine={false}
          axisLine={false}
          fontSize={11}
        />
        <YAxis
          domain={showFiller ? [0, "auto"] : [0, 100]}
          tickLine={false}
          axisLine={false}
          fontSize={11}
        />
        <RechartsTooltip
          contentStyle={{
            backgroundColor: "hsl(var(--card))",
            borderColor: "hsl(var(--border))",
            borderRadius: 12,
            color: "hsl(var(--card-foreground))",
          }}
          labelFormatter={(date) => format(new Date(date), "MMM d, yyyy")}
        />
        {showFiller ? (
          <Line
            dataKey="fillerPer100Words"
            name="Fillers per 100 words"
            stroke={colors[0]}
            strokeWidth={2.5}
            dot={{ r: 3 }}
            connectNulls={false}
          />
        ) : (
          skillNames
            .filter((s) => selected.includes(s))
            .map((skill) => (
              <Line
                key={skill}
                dataKey={skill}
                name={skill[0].toUpperCase() + skill.slice(1)}
                stroke={colors[skillNames.indexOf(skill)]}
                strokeWidth={2.5}
                dot={{ r: 3 }}
                connectNulls={false}
              />
            ))
        )}
      </LineChart>
    </ResponsiveContainer>
  );
  const resetFilters = () => {
    setPeriod("recent");
    setMode("all");
  };
  const emptyState = (
    <div className="flex h-56 flex-col items-center justify-center rounded-xl border border-dashed p-5 text-center">
      {totalProgress > 0 ? (
        <>
          <p className="font-medium">
            None of your {totalProgress} recording
            {totalProgress === 1 ? "" : "s"} match this filter.
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            {mode === "all"
              ? "Try a wider date range to bring them back into view."
              : "Try a wider date range or a different speaking situation."}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={resetFilters}
          >
            Show all recordings
          </Button>
        </>
      ) : (
        <>
          <p className="font-medium">No recordings yet.</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Record your first practice to start a data-backed trend.
          </p>
          <Button asChild variant="outline" size="sm" className="mt-3">
            <Link href="/practice">Record a practice</Link>
          </Button>
        </>
      )}
    </div>
  );
  return (
    <div className="space-y-5 md:col-span-2">
      <Card className="border-primary/20 bg-primary/5 shadow-none">
        <CardContent className="space-y-4 p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">Your rolling 7-day recording goal</h2>
              <p className="mt-1 text-sm font-semibold text-muted-foreground">Rolling 7-day momentum</p>
              <p className="mt-1 text-lg font-bold tabular-nums">
                {completed} {completed === 1 ? "recording" : "recordings"} in the last 7 days
              </p>
            </div>
            <div className="text-right">
              <p className="mb-1 text-xs font-semibold text-muted-foreground">Current daily streak</p>
              <Badge
                variant={currentStreak >= 7 ? "default" : "outline"}
                aria-label={`Current daily streak: ${currentStreak} ${currentStreak === 1 ? "day" : "days"}. ${streakMilestone}.`}
                className="gap-1.5"
              >
                <Flame aria-hidden="true" className="h-3.5 w-3.5" /> {streakMilestone}
              </Badge>
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            {completed} of {goal} recordings in the rolling 7-day window.
            This window slides with time (not a calendar week), so it isn’t tied
            to a timezone reset. Coaching self-reviews are tracked separately.
            Progress is synced to your account.
          </p>
          <div
            role="progressbar"
            aria-label="Weekly recording goal"
            aria-valuemin={0}
            aria-valuemax={goal}
            aria-valuenow={Math.min(goal, completed)}
            aria-valuetext={`${Math.min(goal, completed)} of ${goal} recordings completed`}
            className="h-2 overflow-hidden rounded-full bg-primary/10"
          >
            <div
              className="h-full bg-primary"
              style={{ width: `${Math.min(100, (completed / goal) * 100)}%` }}
            />
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs font-semibold">
              Sessions per week
              <input
                aria-label="Sessions per week"
                type="number"
                min={1}
                max={14}
                step={1}
                value={draftGoal ?? goal}
                onChange={(e) => setDraftGoal(Number(e.target.value))}
                className="mt-2 block w-24 rounded-xl border bg-card p-2.5 text-sm"
              />
            </label>
            <Button variant="outline" disabled={saving} onClick={saveGoal}>
              {saving ? "Saving…" : "Save goal"}
            </Button>
          </div>
        </CardContent>
      </Card>
      <Card className="border-primary/20 bg-primary/5 shadow-none">
        <CardContent className="space-y-4 p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-primary">
                Next recommended exercise
              </p>
              {focus ? (
                <>
                  <h2 className="mt-1 text-xl font-semibold">
                    {focus.exercise.title}
                  </h2>
                  <p className="mt-1 text-sm capitalize text-muted-foreground">
                    {focus.exercise.type} ? {focus.exercise.duration} min
                  </p>
                </>
              ) : (
                <h2 className="mt-1 text-xl font-semibold">
                  Build your first recommendation
                </h2>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {focus && (
                <Badge variant="outline" className="capitalize">
                  {focus.skill} ? {focus.average}/100
                </Badge>
              )}
              {focus && (
                <Badge variant="secondary">
                  {focus.provisional ? "Provisional" : "Personalized"}
                </Badge>
              )}
            </div>
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {focus
              ? (recommendation?.reason ?? focus.reason)
              : "Record a few sessions and your learning plan will suggest a focus exercise based on repeated weak spots."}
          </p>
          {focus && recommendation?.nextAction && (
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">Next step:</span> {recommendation.nextAction}
            </p>
          )}
          {focus && recommendation?.outcome && (
            <p className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">How progress is measured:</span> {recommendation.outcome}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {focus && (
              <Button asChild size="sm">
                <Link href="/coaching">Start this exercise</Link>
              </Button>
            )}
            <Button asChild size="sm" variant="outline">
              <Link href="/practice">Record a practice</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
      <Card className="shadow-none">
        <CardHeader>
          <h3 className="text-lg font-semibold leading-none tracking-tight">
            Performance summary
          </h3>
          <CardDescription>
            Based on {summary.sessions} recording
            {summary.sessions === 1 ? "" : "s"} matching your filters.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {performanceStats.map((stat) => (
              <div key={stat.label} className="rounded-xl border bg-card p-4">
                <dt className="text-xs font-medium text-muted-foreground">
                  {stat.label}
                </dt>
                <dd className="mt-1 text-xl font-bold tabular-nums">
                  {stat.value}
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">
            {summary.trendDelta !== null
              ? `Recent trend compares newer vs earlier scores across ${summary.trendSessions} sessions on rubric ${summary.latestRubricVersion}.`
              : summary.latestRubricVersion
                ? `A trend needs at least 4 sessions on the same rubric version (${summary.latestRubricVersion}); this view has ${summary.trendSessions}.`
                : "A trend needs at least 4 versioned sessions. Reports without a rubric version are not treated as comparable."}
          </p>
        </CardContent>
      </Card>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="skill-progress" className="text-xl font-semibold">
            Follow each skill
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Your most recent 50 recordings.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <label className="text-xs font-semibold">
            Period
            <select
              aria-label="Progress period"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="mt-1 block rounded-xl border bg-card px-3 py-2 text-sm"
            >
              <option value="week">Last 7 days</option>
              <option value="month">Last 30 days</option>
              <option value="recent">Recent recordings</option>
            </select>
          </label>
          <label className="text-xs font-semibold">
            Speaking situation
            <select
              aria-label="Progress practice mode"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              className="mt-1 block max-w-48 rounded-xl border bg-card px-3 py-2 text-sm"
            >
              <option value="all">All modes</option>
              {practiceModes.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <Card className="shadow-none">
        <CardHeader>
          <h3 className="text-lg font-semibold leading-none tracking-tight">
            Six skills, one clear picture
          </h3>
          <CardDescription>
            Toggle a skill to focus your chart. Scores are out of 100.
          </CardDescription>
          <div className="flex flex-wrap gap-2 pt-3">
            {skillNames.map((skill, i) => (
              <button
                type="button"
                key={skill}
                aria-pressed={selected.includes(skill)}
                onClick={() =>
                  setSelected((old) =>
                    old.includes(skill)
                      ? old.filter((s) => s !== skill)
                      : [...old, skill],
                  )
                }
                className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs capitalize ${selected.includes(skill) ? "bg-secondary" : "text-muted-foreground"}`}
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full"
                  style={{ background: colors[i] }}
                />
                {skill}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {summary.spansMultipleRubrics && (
            <div
              role="note"
              className="rounded-xl border border-amber-300/70 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100"
            >
              These recordings span more than one grading standard (or include
              unversioned reports). A jump may reflect a rubric change rather
              than your speaking, so compare within one version for a defensible
              trend.
            </div>
          )}
          {points.length ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {rubricLabels.map((label) => (
                  <Badge key={label} variant="outline">
                    {label}
                  </Badge>
                ))}
                <span>
                  {points.length} of {totalProgress} session
                  {totalProgress === 1 ? "" : "s"} in view
                </span>
              </div>
              <div
                className="h-72"
                role="img"
                aria-label="Selected skill scores across your recordings"
              >
                {selected.length ? (
                  renderChart(points)
                ) : (
                  <p className="p-8 text-center text-sm text-muted-foreground">
                    Select a skill above to display its trend.
                  </p>
                )}
              </div>
              {points.length === 1 && (
                <p className="text-xs text-muted-foreground">
                  One recording so far. Add another on the same rubric to start a
                  trend.
                </p>
              )}
            </>
          ) : (
            emptyState
          )}
        </CardContent>
      </Card>
      <Card className="shadow-none">
        <CardHeader>
          <h3 className="text-lg font-semibold leading-none tracking-tight">
            Fewer fillers, more space
          </h3>
          <CardDescription>
            Transcript filler estimate per 100 words. Counts repeated
            occurrences, not just distinct labels; transcription may omit
            fillers.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {filler.sufficientCount > 0 ? (
            <>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
                <span>
                  <strong className="tabular-nums">
                    {filler.averagePer100}
                  </strong>{" "}
                  average per 100 words
                </span>
                <span>
                  <strong className="tabular-nums">{filler.latestPer100}</strong>{" "}
                  most recent
                </span>
                {filler.trendDelta !== null && (
                  <span
                    className={
                      filler.trendDelta > 0
                        ? "text-destructive"
                        : filler.trendDelta < 0
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-muted-foreground"
                    }
                  >
                    {filler.trendDelta > 0 ? "+" : ""}
                    {filler.trendDelta} vs earlier
                  </span>
                )}
              </div>
              <div
                className="h-64"
                role="img"
                aria-label="Estimated transcript filler occurrences per 100 words"
              >
                {renderChart(fillerPoints, true)}
              </div>
              {filler.excludedCount > 0 && (
                <p className="text-xs text-muted-foreground">
                  {filler.excludedCount} recording
                  {filler.excludedCount === 1 ? "" : "s"} hidden: fewer than{" "}
                  {FILLER_MIN_WORDS} words is too little transcript to estimate
                  fillers reliably.
                </p>
              )}
            </>
          ) : points.length ? (
            <div
              role="status"
              className="flex h-56 flex-col items-center justify-center rounded-xl border border-dashed p-5 text-center"
            >
              <p className="font-medium">
                Not enough transcript for a filler trend.
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                Filler estimates need at least {FILLER_MIN_WORDS} words per
                recording. {filler.excludedCount} short recording
                {filler.excludedCount === 1 ? "" : "s"} hidden.
              </p>
            </div>
          ) : (
            emptyState
          )}
        </CardContent>
      </Card>
      {points.length > 0 && (
        <details className="rounded-xl border bg-card/70 p-4 text-sm">
          <summary className="cursor-pointer font-medium">
            View progress as a table
          </summary>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left">
              <caption className="sr-only">
                Recording scores and transcript filler estimate
              </caption>
              <thead className="bg-muted/70 text-foreground">
                <tr>
                  {["Date", "Mode", ...skillNames, "Fillers / 100 words"].map(
                    (label) => (
                      <th
                        key={label}
                        className="whitespace-nowrap p-2 font-medium capitalize"
                      >
                        {label}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {points.map((point) => (
                  <tr key={point.id} className="border-t">
                    <td className="whitespace-nowrap p-2">
                      {format(new Date(point.date), "MMM d, yyyy")}
                    </td>
                    <td className="p-2 capitalize">{point.practiceMode}</td>
                    {skillNames.map((skill) => (
                      <td key={skill} className="p-2">
                        {point.scores?.[skill] ?? "—"}
                      </td>
                    ))}
                    <td className="p-2">
                      {isFillerSufficient(point)
                        ? point.fillerPer100Words
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
