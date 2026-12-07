import {
  pgTable,
  text,
  varchar,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { usersTable } from './auth';

export const organizationsTable = pgTable(
  'organizations',
  {
    id: text('id').primaryKey(),
    name: varchar('name', { length: 200 }).notNull(),
    slug: varchar('slug', { length: 100 }).notNull().unique(),
    plan: text('plan').notNull().default('free'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [index('organizations_slug_idx').on(table.slug)],
);

export type Organization = typeof organizationsTable.$inferSelect;

export const organizationMembersTable = pgTable(
  'organization_members',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizationsTable.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('member'), // 'admin' | 'manager' | 'member'
    joinedAt: timestamp('joined_at').notNull().defaultNow(),
  },
  (table) => [
    index('org_members_org_idx').on(table.orgId),
    index('org_members_user_idx').on(table.userId),
  ],
);

export type OrganizationMember = typeof organizationMembersTable.$inferSelect;

export const assignmentsTable = pgTable(
  'assignments',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizationsTable.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    topic: text('topic').notNull(),
    category: text('category').notNull().default('General'),
    difficulty: text('difficulty').notNull().default('medium'),
    practiceMode: text('practice_mode').notNull().default('general'),
    assigneeId: text('assignee_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    assignerId: text('assigner_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    dueDate: timestamp('due_date'),
    status: text('status').notNull().default('open'), // 'open' | 'completed' | 'overdue'
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('assignments_org_idx').on(table.orgId),
    index('assignments_assignee_idx').on(table.assigneeId),
  ],
);

export type Assignment = typeof assignmentsTable.$inferSelect;
