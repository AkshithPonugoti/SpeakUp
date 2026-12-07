import {
  check,
  pgTable,
  text,
  integer,
  timestamp,
  jsonb,
  primaryKey,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./auth";
export const learningProgressTable = pgTable(
  "learning_progress",
  {
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    mode: text("mode").notNull(),
    rubricVersion: text("rubric_version").notNull(),
    targetSkill: text("target_skill"),
    recommendedLevel: text("recommended_level").notNull().default("medium"),
    overrideLevel: text("override_level"),
    successfulSteps: integer("successful_steps").notNull().default(0),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.mode, table.rubricVersion] }),
  ],
);
export type RoleplaySummary = {
  summary: string;
  strengths: string[];
  improvements: string[];
  scores: {
    relevance: number;
    structure: number;
    responsiveness: number;
  } | null;
  limitation: string;
  provider: string;
};
export const roleplayConversationsTable = pgTable(
  "roleplay_conversations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    mode: text("mode").notNull(),
    scenario: text("scenario").notNull(),
    maxTurns: integer("max_turns").notNull(),
    status: text("status").notNull().default("active"),
    openingPrompt: text("opening_prompt").notNull(),
    context: jsonb("context")
      .$type<{
        audience: string;
        jobRole: string;
        purpose: string;
        timeLimitSeconds: number | null;
      }>()
      .notNull(),
    summary: jsonb("summary").$type<RoleplaySummary>(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [index("roleplay_owner_idx").on(table.userId, table.updatedAt)],
);
export const roleplayTurnsTable = pgTable(
  "roleplay_turns",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => roleplayConversationsTable.id, { onDelete: "cascade" }),
    turnNumber: integer("turn_number").notNull(),
    clientKey: text("client_key").notNull(),
    generationKey: text("generation_key"),
    prompt: text("prompt").notNull(),
    answer: text("answer").notNull(),
    source: text("source").notNull().default("typed"),
    status: text("status").notNull().default("pending"),
    followup: text("followup"),
    provider: text("provider"),
    responseLatencyMs: integer("response_latency_ms"),
    latencyOrigin: text("latency_origin"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("roleplay_turn_key_idx").on(
      table.conversationId,
      table.clientKey,
    ),
    uniqueIndex("roleplay_turn_number_idx").on(
      table.conversationId,
      table.turnNumber,
    ),
    check(
      "roleplay_turns_response_latency_check",
      sql`${table.responseLatencyMs} IS NULL OR ${table.responseLatencyMs} BETWEEN 0 AND 1800000`,
    ),
    check(
      "roleplay_turns_latency_origin_check",
      sql`${table.latencyOrigin} IS NULL OR ${table.latencyOrigin} IN ('prompt_display', 'speech_end')`,
    ),
    check(
      "roleplay_turns_timing_pair_check",
      sql`(${table.responseLatencyMs} IS NULL) = (${table.latencyOrigin} IS NULL)`,
    ),
  ],
);
