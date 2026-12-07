import { index, pgTable, timestamp, varchar } from 'drizzle-orm/pg-core';
import { usersTable } from './auth';

export const accountActionsTable = pgTable('account_actions', {
  id: varchar('id').primaryKey(),
  userId: varchar('user_id').notNull().references(() => usersTable.id, { onDelete: 'cascade' }),
  tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
  kind: varchar('kind', { enum: ['verify', 'reset'] }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
}, table => [index('account_actions_user_idx').on(table.userId)]);
