import { boolean, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// The existing access tables (migrations/platform/0002, 0009). Tenant-scoped: tenant_id on
// every row, FORCE ROW LEVEL SECURITY. Migrations stay the only way to change them.
const platform = pgSchema('platform');

export const role = platform.table('role', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  isSystem: boolean('is_system').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const rolePermission = platform.table('role_permission', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  roleId: uuid('role_id').notNull(),
  permission: text('permission').notNull(),
});

export const userRole = platform.table('user_role', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  roleId: uuid('role_id').notNull(),
  scope: text('scope', { enum: ['self', 'department', 'tenant'] }).notNull(),
});

// Append-only for erp_app (UPDATE and DELETE revoked).
export const securityEvent = platform.table('security_event', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  kind: text('kind', { enum: ['permission_denied'] }).notNull(),
  actorId: text('actor_id').notNull(),
  requestId: text('request_id').notNull(),
  detail: jsonb('detail').notNull(),
});

// Read-only view of the tenancy module's table (migrations/platform/0012): enough to know a user
// exists and is not disabled, without importing tenancy code.
export const tenantUser = platform.table('tenant_user', {
  id: uuid('id').notNull(),
  tenantId: uuid('tenant_id').notNull(),
  status: text('status', { enum: ['active', 'disabled'] }).notNull(),
});
