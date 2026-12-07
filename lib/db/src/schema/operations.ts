import { pgTable, text, integer, timestamp } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";
export const accountStoragePreferencesTable = pgTable("account_storage_preferences", {
  userId: text("user_id").primaryKey().references(() => usersTable.id, { onDelete: "cascade" }),
  retentionDays: integer("retention_days").notNull().default(0),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
