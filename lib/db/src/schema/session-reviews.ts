import {
  pgTable,
  serial,
  text,
  integer,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { usersTable } from './auth';
import { practiceSessionsTable } from './sessions';

export const sessionReviewsTable = pgTable(
  'session_reviews',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => practiceSessionsTable.id, { onDelete: 'cascade' }),
    reviewerId: text('reviewer_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    revieweeId: text('reviewee_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    timestampSeconds: integer('timestamp_seconds').notNull().default(0),
    type: text('type').notNull().default('text'), // 'text' | 'audio'
    content: text('content').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('session_reviews_session_idx').on(table.sessionId),
    index('session_reviews_reviewer_idx').on(table.reviewerId),
  ],
);

export type SessionReview = typeof sessionReviewsTable.$inferSelect;
export type InsertSessionReview = typeof sessionReviewsTable.$inferInsert;
