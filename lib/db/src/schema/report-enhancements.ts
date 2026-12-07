import { pgTable, serial, integer, text, jsonb, timestamp, index } from 'drizzle-orm/pg-core';
import { usersTable } from './auth';
import { practiceSessionsTable, type SpeechFeedback } from './sessions';

export const transcriptRevisionsTable = pgTable('transcript_revisions', {
  id: serial('id').primaryKey(),
  userId: text('user_id').notNull().references(() => usersTable.id, { onDelete: 'cascade' }),
  sessionId: integer('session_id').notNull().references(() => practiceSessionsTable.id, { onDelete: 'cascade' }),
  transcript: text('transcript').notNull(),
  reason: text('reason').notNull().default(''),
  scores: jsonb('scores').$type<Record<string, number>>().notNull(),
  feedback: jsonb('feedback').$type<SpeechFeedback>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [index('transcript_revisions_owner_session_idx').on(table.userId, table.sessionId)]);

export const feedbackEventsTable = pgTable('feedback_events', {
  id: serial('id').primaryKey(),
  userId: text('user_id').notNull().references(() => usersTable.id, { onDelete: 'cascade' }),
  sessionId: integer('session_id').notNull().references(() => practiceSessionsTable.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  comment: text('comment').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [index('feedback_events_owner_session_idx').on(table.userId, table.sessionId)]);
