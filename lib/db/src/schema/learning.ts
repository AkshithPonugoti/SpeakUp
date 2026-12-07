import {
  check,
  pgTable,
  text,
  integer,
  timestamp,
  primaryKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./auth";

export const learningPreferencesTable = pgTable(
  "learning_preferences",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    weeklyGoal: integer("weekly_goal").notNull().default(3),
    audience: text("audience").notNull().default(""),
    jobRole: text("job_role").notNull().default(""),
    purpose: text("purpose").notNull().default(""),
    timeLimitSeconds: integer("time_limit_seconds"),
    formalityLevel: text("formality_level").notNull().default("professional"),
    tone: text("tone").notNull().default("confident"),
    roleplayVoiceProvider: text("roleplay_voice_provider")
      .notNull()
      .default("browser"),
  },
  (table) => [
    check(
      "learning_preferences_roleplay_voice_provider_check",
      sql`${table.roleplayVoiceProvider} IN ('browser', 'openai', 'elevenlabs')`,
    ),
  ],
);
export const coachingCompletionsTable = pgTable(
  "coaching_completions",
  {
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    exerciseKey: text("exercise_key").notNull(),
    reflection: text("reflection").notNull(),
    elapsedSeconds: integer("elapsed_seconds").notNull(),
    completedAt: timestamp("completed_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.exerciseKey] })],
);
