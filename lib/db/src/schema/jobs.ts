import { pgTable, text, integer, jsonb, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { usersTable } from './auth';
import { sql } from 'drizzle-orm';
export const deletedAnalysisRequestsTable = pgTable('deleted_analysis_requests', {
  userId: text('user_id').notNull().references(() => usersTable.id, { onDelete: 'cascade' }),
  clientRequestId: text('client_request_id').notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [uniqueIndex('deleted_analysis_requests_owner_request_idx').on(table.userId, table.clientRequestId)]);
export const analysisJobsTable = pgTable('analysis_jobs', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => usersTable.id, { onDelete: 'cascade' }),
  clientRequestId: text('client_request_id').notNull(),
  status: text('status').notNull().default('queued'),
  stage: text('stage').notNull().default('queued'),
  inputPath: text('input_path'),
  payload: jsonb('payload').notNull(),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull().default(sql`now() + interval '24 hours'`),
  leaseToken: text('lease_token'),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  sessionId: integer('session_id'),
  requestId: text('request_id'),
  error: text('error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [uniqueIndex('analysis_jobs_request_idx').on(table.userId, table.clientRequestId), index('analysis_jobs_queue_idx').on(table.status, table.leaseUntil)]);
