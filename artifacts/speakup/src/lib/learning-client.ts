import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@workspace/auth-web";
import type { PracticeExercise } from "@workspace/api-client-react";

export const practiceModes = [
  {
    id: "general",
    title: "Everyday speaking",
    description: "Explain an idea clearly and comfortably.",
  },
  {
    id: "interview",
    title: "Interview",
    description: "Answer directly with evidence from your experience.",
  },
  {
    id: "presentation",
    title: "Presentation",
    description: "Guide an audience from your opening to a takeaway.",
  },
  {
    id: "storytelling",
    title: "Storytelling",
    description: "Build a story with a setting, turning point, and ending.",
  },
  {
    id: "debate",
    title: "Debate",
    description: "Make a claim, support it, and address a counterargument.",
  },
  {
    id: "conversation",
    title: "Conversation",
    description: "Respond naturally with a clear point and a follow-up.",
  },
] as const;
export type PracticeMode = (typeof practiceModes)[number]["id"];
export interface LearningCompletion {
  completedAt: string;
  reflection: string;
  elapsedSeconds: number;
}
export interface LearningData {
  context: LearningContext;
  adaptive: AdaptiveProgress[];
  plan: {
    basedOnSessions: number;
    comparableSessions?: number;
    rubricVersion?: string | null;
    focusSkills: {
      skill: string;
      average: number;
      lowSessionCount: number;
      reason: string;
      provisional?: boolean;
      evidence?: {
        basedOnSessions: number;
        comparableSessions?: number;
        lowSessionCount: number;
        average: number;
        rubricVersion?: string | null;
        comparableHistory?: boolean;
      };
      exercise: PracticeExercise;
      exerciseKey?: string;
      progressionLevel?: number;
      completedBefore?: boolean;
    }[];
    recommendation?: {
      skill: string | null;
      title: string | null;
      reason: string;
      exerciseKey: string | null;
      provisional: boolean;
      evidence?: { basedOnSessions: number; comparableHistory?: boolean; [k: string]: unknown };
      nextAction: string;
      outcome: string;
      comparableHistory?: boolean;
    };
    nextSteps: string[];
  };
  progress: {
    id: number;
    date: string;
    practiceMode: string;
    rubricVersion?: string | null;
    duration?: number;
    scores: Record<string, number>;
    fillerCount: number;
    fillerPer100Words: number;
    wordCount: number;
    hasTranscript?: boolean;
    transcriptSufficient?: boolean;
  }[];
  weeklyGoal: number;
  weeklyCompleted: number;
  completions: Record<string, LearningCompletion>;
}
export interface LearningContext {
  audience: string;
  jobRole: string;
  purpose: string;
  timeLimitSeconds: number | null;
}
export interface AdaptiveProgress {
  mode: string;
  rubricVersion: string;
  baselineReady: boolean;
  sampleCount: number;
  baselineSampleCount: number;
  targetSkill: string | null;
  recommendedLevel: string;
  overrideLevel: string | null;
  level: string;
  successfulSteps: number;
  target: string;
  rule: string;
}
export interface Rubrics {
  modes: {
    id: string;
    title: string;
    description: string;
    criteria: string;
    weights: Record<string, number>;
  }[];
  limitations: string[];
  bands: { minimum: number; label: string; description: string }[];
  version: string;
}
async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${import.meta.env.BASE_URL}api/${path}`, {
    credentials: "include",
    ...(body !== undefined
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(
      result.error || "Could not save your changes. Please try again.",
    );
  return result;
}
export function useLearning() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["learning", user?.id],
    queryFn: () => request<LearningData>("learning"),
    enabled: Boolean(user?.id),
  });
}
export function useRubrics() {
  return useQuery({
    queryKey: ["rubrics"],
    queryFn: () => request<Rubrics>("rubrics"),
    staleTime: Infinity,
  });
}
export function useSaveLearning() {
  const { user } = useAuth();
  const client = useQueryClient();
  return {
    context: async (context: LearningContext) => {
      const result = await request<LearningContext>(
        "learning/context",
        context,
      );
      await client.invalidateQueries({ queryKey: ["learning", user?.id] });
      return result;
    },
    progression: async (mode: string, overrideLevel: string | null) => {
      await request("learning/progression", { mode, overrideLevel });
      await client.invalidateQueries({ queryKey: ["learning", user?.id] });
    },
    goal: async (weeklyGoal: number) => {
      const result = await request<{ weeklyGoal: number }>("learning/goal", {
        weeklyGoal,
      });
      client.setQueryData<LearningData>(["learning", user?.id], (old) =>
        old ? { ...old, weeklyGoal: result.weeklyGoal } : old,
      );
      return result;
    },
    completion: async (
      exerciseKey: string,
      reflection: string,
      elapsedSeconds: number,
      durationSeconds: number,
    ) => {
      const result = await request<LearningCompletion>("learning/completions", {
        exerciseKey,
        reflection,
        elapsedSeconds,
        durationSeconds,
        selfReviewed: true,
      });
      client.setQueryData<LearningData>(["learning", user?.id], (old) =>
        old
          ? {
              ...old,
              completions: { ...old.completions, [exerciseKey]: result },
            }
          : old,
      );
      return result;
    },
  };
}
