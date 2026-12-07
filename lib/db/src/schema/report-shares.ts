import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { usersTable } from "./auth";
import { practiceSessionsTable } from "./sessions";

export const reportSharesTable = pgTable(
  "report_shares",
  {
    shareId: text("share_id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    sessionId: integer("session_id").notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.sessionId, table.userId],
      foreignColumns: [practiceSessionsTable.id, practiceSessionsTable.userId],
      name: "report_shares_owned_session_fk",
    }).onDelete("cascade"),
    check(
      "report_shares_expiry_check",
      sql`${table.expiresAt} > ${table.createdAt}`,
    ),
    uniqueIndex("report_shares_token_hash_idx").on(table.tokenHash),
    index("report_shares_owner_session_idx").on(
      table.userId,
      table.sessionId,
      table.createdAt,
    ),
    index("report_shares_expiry_idx").on(table.expiresAt),
  ],
);

export type ReportShare = typeof reportSharesTable.$inferSelect;
