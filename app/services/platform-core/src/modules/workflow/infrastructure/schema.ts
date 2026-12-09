import { integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// The workflow tables (migrations/workflow/0001). Tenant-scoped: tenant_id on every row, FORCE ROW LEVEL
// SECURITY, composite FKs (tenant_id, x_id). Migrations stay the only way to change them.
const workflow = pgSchema('workflow');

export const definition = workflow.table('definition', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  documentType: text('document_type').notNull(),
  name: text('name').notNull(),
  draft: jsonb('draft'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const version = workflow.table('version', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  definitionId: uuid('definition_id').notNull(),
  number: integer('number').notNull(),
  graph: jsonb('graph').notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
  publishedBy: uuid('published_by'),
});

export const assignment = workflow.table('assignment', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  documentType: text('document_type').notNull(),
  departmentId: uuid('department_id'),
  definitionId: uuid('definition_id').notNull(),
});

export const request = workflow.table('request', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  documentType: text('document_type').notNull(),
  documentId: uuid('document_id').notNull(),
  versionId: uuid('version_id').notNull(),
  requesterEmployeeId: uuid('requester_employee_id').notNull(),
  filedBy: uuid('filed_by'),
  status: text('status', { enum: ['in_progress', 'returned', 'approved', 'refused', 'withdrawn'] }).notNull(),
  level: text('level'),
  returnedFrom: text('returned_from'),
  revision: integer('revision').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const decision = workflow.table('decision', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  requestId: uuid('request_id').notNull(),
  revision: integer('revision').notNull(),
  level: text('level'),
  state: text('state'),
  action: text('action', { enum: ['submit', 'resubmit', 'choose', 'withdraw', 'admin_return', 'admin_move', 'admin_cancel'] }).notNull(),
  actor: uuid('actor'),
  comment: text('comment'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});
