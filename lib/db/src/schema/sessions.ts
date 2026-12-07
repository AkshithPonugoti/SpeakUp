import { pgTable, serial, text, integer, real, jsonb, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const speechScoresSchema = z.object({
  grammar: z.number(),
  vocabulary: z.number(),
  fluency: z.number(),
  structure: z.number(),
  relevance: z.number(),
  confidence: z.number(),
  overall: z.number(),
});

export const speechFeedbackSchema = z.object({
  summary: z.string(),
  strengths: z.array(z.string()),
  weaknesses: z.array(z.string()),
  improvements: z.array(z.string()),
  grammarErrors: z.array(z.string()),
  repeatedWords: z.array(z.string()),
  fillerWords: z.array(z.string()),
  advancedVocabSuggestions: z.array(z.string()).optional(),
  missingConclusion: z.boolean(),
  scoreEvidence: z.array(z.object({
    skill: z.enum(["grammar", "vocabulary", "fluency", "structure", "relevance", "confidence"]),
    quote: z.string(), reason: z.string(), suggestion: z.string(),
  })).optional(),
  grammarCorrections: z.array(z.object({
    original: z.string(), corrected: z.string(), explanation: z.string(),
  })).optional(),
  improvedSpeech: z.string().optional(),
  rewriteChanges: z.array(z.string()).optional(),
  assessmentReliability: z.object({ level: z.enum(["limited", "moderate", "strong"]), reasons: z.array(z.string()) }).optional(),
  speakingLevel: z.string(),
  practiceRecommendation: z.string(),
});

export type SpeechScores = z.infer<typeof speechScoresSchema>;
export type SpeechFeedback = z.infer<typeof speechFeedbackSchema>;
export type DeliveryMetrics = {
  audioDuration: number;
  speakingSeconds: number;
  pauseCount: number;
  longestPause: number;
  pauseDetection?:
    | { method: "ambient-rms-p90-2s-v1"; thresholdRms: number }
    | { method: "fixed-rms-v1"; thresholdRms: 0.015 };
  pitch?: {
    method: "yin-frame-v1";
    sourceSampleRate: number;
    sampleCount: number;
    analyzedSeconds: number;
    medianHz: number;
    lowHz: number;
    highHz: number;
    rangeHz: number;
    variationSemitones: number;
  };
  vocalStability?: {
    method: "adjacent-voiced-frames-v1";
    sampleCount: number;
    estimatedJitterPercent: number;
    estimatedShimmerPercent: number;
  };
};
export type VisualPresenceMetrics = {
  method: "mediapipe-face-landmarker-v1";
  sampleCount: number;
  faceSampleCount: number;
  gazeSampleCount: number;
  stabilitySampleCount: number;
  analyzedDurationSeconds: number;
  facePresencePercent: number;
  estimatedCameraGazePercent: number;
  estimatedFramingPercent: number;
  estimatedHeadStabilityPercent: number;
};

export const practiceSessionsTable = pgTable(
  "practice_sessions",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id").notNull(),
    topic: text("topic").notNull(),
    category: text("category").notNull(),
    difficulty: text("difficulty").notNull(),
    practiceMode: text("practice_mode").default("general").notNull(),
    rubricVersion: text("rubric_version"),
    clientRequestId: text("client_request_id"),
    duration: integer("duration").notNull(),
    transcript: text("transcript").notNull(),
    transcriptionSource: text("transcription_source"),
    transcriptionProvider: text("transcription_provider"),
    timingQuality: text("timing_quality"),
    transcriptSegments: jsonb("transcript_segments").$type<Array<{ start: number; end: number; text: string }>>(),
    wordCount: integer("word_count").notNull(),
    sentenceCount: integer("sentence_count").notNull(),
    scores: jsonb("scores").$type<SpeechScores>().notNull(),
    feedback: jsonb("feedback").$type<SpeechFeedback>().notNull(),
    deliveryMetrics: jsonb("delivery_metrics").$type<DeliveryMetrics>(),
    visualPresenceMetrics: jsonb("visual_presence_metrics").$type<VisualPresenceMetrics>(),
    audioUrl: text("audio_url"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("practice_sessions_user_id_idx").on(table.userId),
    index("practice_sessions_created_at_idx").on(table.createdAt),
    uniqueIndex("practice_sessions_request_idx").on(table.userId, table.clientRequestId),
    uniqueIndex("practice_sessions_id_user_idx").on(table.id, table.userId),
  ]
);

export const insertPracticeSessionSchema = createInsertSchema(practiceSessionsTable).omit({
  id: true,
  createdAt: true,
});

export type InsertPracticeSession = z.infer<typeof insertPracticeSessionSchema>;
export type PracticeSession = typeof practiceSessionsTable.$inferSelect;
