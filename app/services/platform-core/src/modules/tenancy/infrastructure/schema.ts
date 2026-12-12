import { pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// The existing tenant table (migrations/platform/0001, 0005), FORCE ROW LEVEL SECURITY: a
// transaction sees only the tenant in app.tenant_id. Migrations stay the only way to change it.
// admin_access_log is written by the kernel (tenant-connection.ts, spec §7), so it has no table here.
const platform = pgSchema('platform');

export const tenant = platform.table('tenant', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  isolationMode: text('isolation_mode', { enum: ['shared', 'dedicated'] }).notNull().default('shared'),
  status: text('status', { enum: ['active', 'suspended', 'soft_deleted', 'provisioning'] }).notNull().default('active'),
  dbServer: text('db_server'),
  dbName: text('db_name').unique(),
  statusChangedAt: timestamp('status_changed_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// migrations/platform/0012. The tenant's Keycloak logins, FORCE ROW LEVEL SECURITY.
export const tenantUser = platform.table('tenant_user', {
  id: uuid('id').primaryKey(), // Keycloak `sub`
  tenantId: uuid('tenant_id').notNull(),
  email: text('email').notNull(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  status: text('status', { enum: ['active', 'disabled'] }).notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// migrations/platform/0013. Every tenant's name and status for the staff list; no RLS, kept by a trigger.
export const tenantDirectory = platform.table('tenant_directory', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  status: text('status', { enum: ['active', 'suspended', 'soft_deleted', 'provisioning'] }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  isolationMode: text('isolation_mode', { enum: ['shared', 'dedicated'] }).notNull(),
  dbServer: text('db_server'),
  dbName: text('db_name'),
});
