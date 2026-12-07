import React, { useState, useEffect } from "react";
import LearningContext from "@/components/LearningContext";
import AdaptiveTarget from "@/components/AdaptiveTarget";
import { useGetRandomTopic } from "@workspace/api-client-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2, Mic, RefreshCw, Sparkles, Clock, Info } from "lucide-react";
import { useLocation } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  practiceModes,
  useRubrics,
  useLearning,
  useSaveLearning,
  type PracticeMode,
} from "@/lib/learning-client";

const CATEGORIES = [
  "Technology",
  "Business",
  "Education",
  "Environment",
  "Healthcare",
  "Leadership",
  "Interview",
  "Storytelling",
  "CurrentAffairs",
  "PersonalExperiences",
  "PersuasiveSpeaking",
  "Debate",
];

export default function Practice() {
  const [, setLocation] = useLocation();
  const [category, setCategory] = useState<string>("any");
  const [goal, setGoal] = useState("Clear structure");
  const [difficulty, setDifficulty] = useState<string>("medium");
  const [generateCount, setGenerateCount] = useState(0);
  const [practiceMode, setPracticeMode] = useState<PracticeMode>(() => {
    try {
      const saved = sessionStorage.getItem("speakup_practice_mode");
      return practiceModes.find((mode) => mode.id === saved)?.id ?? "general";
    } catch {
      return "general";
    }
  });
  const [standardsOpen, setStandardsOpen] = useState(false);
  const rubrics = useRubrics();
  const learning = useLearning();
  const saveLearning = useSaveLearning();
  const [levelSaving, setLevelSaving] = useState(false),
    [levelError, setLevelError] = useState("");
  const adaptive = learning.data?.adaptive?.find(
    (item) => item.mode === practiceMode,
  );
  useEffect(() => {
    if (adaptive) setDifficulty(adaptive.level);
  }, [practiceMode, adaptive?.level]);

  const {
    data: topic,
    isFetching,
    isError,
  } = useGetRandomTopic(
    {
      ...(category !== "any" ? { category: category as any } : {}),
      difficulty: difficulty as any,
      practiceMode,
    },
    {
      query: {
        enabled: generateCount > 0,
        queryKey: [
          "randomTopic",
          category,
          difficulty,
          practiceMode,
          generateCount,
        ] as any,
      },
    },
  );

  const handleGenerate = () => {
    setGenerateCount((prev) => prev + 1);
  };

  const handleStart = () => {
    if (topic) {
      sessionStorage.setItem(
        "speakup_current_topic",
        JSON.stringify({ ...topic, practiceMode }),
      );
      sessionStorage.setItem("speakup_practice_mode", practiceMode);
      sessionStorage.setItem("speakup_practice_goal", goal);
      sessionStorage.removeItem("speakup_retry_session");
      setLocation("/record");
    }
  };

  return (
    <div className="p-6 md:p-8 max-w-4xl mx-auto space-y-8 animate-in fade-in duration-500">
      <LearningContext />
      <AdaptiveTarget mode={practiceMode} onLevel={setDifficulty} />
      {levelError && (
        <p role="alert" className="text-sm">
          {levelError}
        </p>
      )}
      <Button variant="outline" onClick={() => setLocation("/roleplay")}>
        Practice a saved conversation or interview
      </Button>
      <div>
        <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-primary">
          One good rep starts here
        </p>
        <h1 className="text-fluid-page-title font-extrabold tracking-tight">
          Make your next speech count.
        </h1>
        <p className="text-muted-foreground mt-3">
          Choose a real speaking situation, find your prompt, and practice with
          purpose.
        </p>
      </div>

      <section aria-labelledby="practice-modes">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 id="practice-modes" className="text-lg font-semibold">
            What are you practicing for?
          </h2>
          <Button variant="link" onClick={() => setStandardsOpen(true)}>
            See grading standards
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {practiceModes.map((mode) => (
            <button
              key={mode.id}
              type="button"
              aria-pressed={practiceMode === mode.id}
              onClick={() => {
                setPracticeMode(mode.id);
                setGenerateCount(0);
                try {
                  sessionStorage.setItem("speakup_practice_mode", mode.id);
                } catch {
                  /* Mode stays usable for this visit. */
                }
              }}
              className={`rounded-2xl border p-5 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${practiceMode === mode.id ? "border-primary bg-primary/10 dark:bg-primary/20" : "bg-card hover:border-primary/40"}`}
            >
              <span className="font-semibold">{mode.title}</span>
              <span className="mt-2 block text-sm leading-relaxed text-muted-foreground">
                {mode.description}
              </span>
            </button>
          ))}
        </div>
      </section>

      <div className="grid md:grid-cols-12 gap-8">
        {/* Controls */}
        <div className="md:col-span-4 space-y-6">
          <Card className="bg-card/50 backdrop-blur-sm border-border/50">
            <CardHeader>
              <h2 className="text-lg font-semibold leading-none tracking-tight">Topic parameters</h2>
              <CardDescription>Tailor your practice session.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-semibold text-foreground">
                  Category
                </label>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger className="bg-background">
                    <SelectValue placeholder="Any Category" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="any">Any Category</SelectItem>
                    {CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c.replace(/([A-Z])/g, " $1").trim()}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-semibold text-foreground">
                  Difficulty
                </label>
                <Select
                  value={difficulty}
                  disabled={levelSaving}
                  onValueChange={async (value) => {
                    setDifficulty(value);
                    setLevelSaving(true);
                    setLevelError("");
                    try {
                      await saveLearning.progression(practiceMode, value);
                    } catch (error) {
                      setLevelError(
                        error instanceof Error
                          ? error.message
                          : "Could not save level",
                      );
                      if (adaptive) setDifficulty(adaptive.level);
                    } finally {
                      setLevelSaving(false);
                    }
                  }}
                >
                  <SelectTrigger className="bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="easy">Easy</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="hard">Hard</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold mb-2">
                  Today's focus
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    "Clear structure",
                    "Fewer fillers",
                    "Better vocabulary",
                    "Stronger conclusion",
                  ].map((item) => (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={goal === item}
                      onClick={() => setGoal(item)}
                      className={`rounded-xl border p-2.5 text-xs font-medium text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary ${goal === item ? "bg-primary/10 border-primary text-primary dark:bg-primary/20" : "border-border hover:bg-muted"}`}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </fieldset>
              <Button
                onClick={handleGenerate}
                className="w-full font-bold shadow-md shadow-primary/20 mt-4"
                disabled={isFetching}
              >
                {isFetching ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4 mr-2" />
                )}
                {topic ? "Generate Another" : "Generate Topic"}
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* Topic Display */}
        <div className="md:col-span-8">
          <AnimatePresence mode="wait">
            {isError ? (
              <div
                role="alert"
                className="rounded-2xl border border-border bg-card p-8 space-y-4 text-center"
              >
                <h2 className="text-xl font-bold">Your topic couldn't load</h2>
                <p className="text-muted-foreground">
                  Try again to get a speaking prompt.
                </p>
                <Button onClick={handleGenerate}>Try again</Button>
              </div>
            ) : generateCount === 0 ? (
              <motion.div
                key="empty"
                initial={false}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="h-full min-h-[300px] flex flex-col items-center justify-center text-center p-8 rounded-2xl border-2 border-dashed border-border/50 bg-card/20"
              >
                <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mb-4 text-primary">
                  <Sparkles className="w-8 h-8" />
                </div>
                <h2 className="text-xl font-bold mb-2">Ready to generate</h2>
                <p className="text-muted-foreground max-w-sm">
                  Select your parameters and hit generate to receive a custom
                  speaking prompt.
                </p>
              </motion.div>
            ) : isFetching ? (
              <motion.div
                key="loading"
                initial={false}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="h-full min-h-[300px] flex flex-col items-center justify-center"
              >
                <Loader2 className="w-10 h-10 animate-spin text-primary mb-4" />
                <p className="text-muted-foreground font-medium animate-pulse">
                  Crafting your topic...
                </p>
              </motion.div>
            ) : topic ? (
              <motion.div
                key="topic"
                initial={false}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                className="h-full"
              >
                <Card className="h-full bg-gradient-to-br from-card to-card/50 border-border/50 shadow-xl overflow-hidden relative">
                  <div className="absolute top-0 right-0 w-64 h-64 bg-primary/5 rounded-full blur-3xl pointer-events-none transform translate-x-1/2 -translate-y-1/2" />

                  <CardHeader className="pb-4">
                    <div className="flex items-center gap-2 mb-4">
                      <Badge
                        variant="secondary"
                        className="bg-primary/10 text-primary border-primary/30 dark:bg-primary/20"
                      >
                        {topic.category.replace(/([A-Z])/g, " $1").trim()}
                      </Badge>
                      <Badge variant="outline" className="capitalize">
                        {topic.difficulty}
                      </Badge>
                      <div className="flex items-center gap-1 text-xs font-medium text-muted-foreground ml-auto">
                        <Clock className="w-3.5 h-3.5" />~
                        {topic.estimatedMinutes} min
                      </div>
                    </div>
                    <h2 className="text-2xl md:text-3xl font-extrabold leading-tight">
                      "{topic.title}"
                    </h2>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    {topic.tips && topic.tips.length > 0 && (
                      <div className="bg-muted/60 rounded-xl p-4 border border-border/80">
                        <h3 className="flex items-center gap-2 font-semibold text-sm mb-3 text-foreground">
                          <Info aria-hidden="true" className="w-4 h-4 text-primary" />
                          Preparation Tips
                        </h3>
                        <ul className="space-y-2">
                          {topic.tips.map((tip, idx) => (
                            <li
                              key={idx}
                              className="text-sm text-muted-foreground flex items-start gap-2"
                            >
                              <span className="text-primary font-bold mt-0.5">
                                •
                              </span>
                              {tip}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="pt-4">
                      <Button
                        size="lg"
                        className="w-full h-14 text-lg font-bold group shadow-lg shadow-primary/20"
                        onClick={handleStart}
                      >
                        <Mic className="w-5 h-5 mr-2 group-hover:scale-110 transition-transform" />
                        Start Recording
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </div>
      <Dialog open={standardsOpen} onOpenChange={setStandardsOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>How this mode is graded</DialogTitle>
            <DialogDescription>
              The same six skills, weighted for your speaking situation.
            </DialogDescription>
          </DialogHeader>
          {rubrics.isLoading ? (
            <p role="status">Loading grading standards…</p>
          ) : rubrics.isError ? (
            <div role="alert">
              <p>Standards couldn’t load.</p>
              <Button variant="outline" onClick={() => rubrics.refetch()}>
                Try again
              </Button>
            </div>
          ) : (
            (() => {
              const mode = rubrics.data?.modes.find(
                (item) => item.id === practiceMode,
              );
              return mode ? (
                <div className="space-y-5">
                  <h3 className="font-semibold">{mode.title}</h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {mode.criteria}
                  </p>
                  <dl className="grid grid-cols-2 gap-3">
                    {Object.entries(mode.weights).map(([skill, weight]) => (
                      <div key={skill} className="rounded-xl border p-3">
                        <dt className="text-sm capitalize">{skill}</dt>
                        <dd className="mt-1 font-semibold">
                          {Math.round(weight <= 1 ? weight * 100 : weight)}%
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {rubrics.data?.limitations.map((limitation) => (
                    <p
                      key={limitation}
                      className="text-xs leading-relaxed text-muted-foreground"
                    >
                      {limitation}
                    </p>
                  ))}
                </div>
              ) : null;
            })()
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
