import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

export type LearningSprintTaskKind = "drill" | "recording" | "reflection";

export type LearningSprintItemSnapshot = {
  id: string;
  day: number;
  order: number;
  taskKind: LearningSprintTaskKind;
  title: string;
  goal: string;
  prompt: string;
  durationMinutes: number;
  durationGuidance: string;
  mode: string;
};

export type LearningSprintCatalogSnapshot = {
  id: string;
  version: string;
  title: string;
  summary: string;
  outcome: string;
  items: LearningSprintItemSnapshot[];
};

export const learningSprintEnrollmentsTable = pgTable(
  "learning_sprint_enrollments",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    programId: text("program_id").notNull(),
    catalogVersion: text("catalog_version").notNull(),
    status: text("status").notNull().default("active"),
    catalogSnapshot: jsonb("catalog_snapshot")
      .$type<LearningSprintCatalogSnapshot>()
      .notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    abandonedAt: timestamp("abandoned_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "learning_sprint_enrollments_status_check",
      sql`${table.status} in ('active', 'completed', 'abandoned')`,
    ),
    uniqueIndex("learning_sprint_enrollments_id_user_idx").on(
      table.id,
      table.userId,
    ),
    uniqueIndex("learning_sprint_one_active_per_user_idx")
      .on(table.userId)
      .where(sql`${table.status} = 'active'`),
    index("learning_sprint_owner_history_idx").on(
      table.userId,
      table.startedAt,
    ),
  ],
);

export const learningSprintCompletionsTable = pgTable(
  "learning_sprint_completions",
  {
    sprintId: text("sprint_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull(),
    itemSnapshot: jsonb("item_snapshot")
      .$type<LearningSprintItemSnapshot>()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.sprintId, table.itemId] }),
    foreignKey({
      columns: [table.sprintId, table.userId],
      foreignColumns: [
        learningSprintEnrollmentsTable.id,
        learningSprintEnrollmentsTable.userId,
      ],
      name: "learning_sprint_completions_owner_fk",
    }).onDelete("cascade"),
    index("learning_sprint_completions_owner_idx").on(
      table.userId,
      table.completedAt,
    ),
  ],
);

export type LearningSprintEnrollment =
  typeof learningSprintEnrollmentsTable.$inferSelect;
export type LearningSprintCompletion =
  typeof learningSprintCompletionsTable.$inferSelect;
