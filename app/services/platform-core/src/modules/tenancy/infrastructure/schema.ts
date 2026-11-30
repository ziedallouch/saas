import { pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// The existing tenant table (migrations/platform/0001, 0005), FORCE ROW LEVEL SECURITY: a
// transaction sees only the tenant in app.tenant_id. Migrations stay the only way to change it.
// admin_access_log is written by the kernel (tenant-connection.ts, spec §7), so it has no table here.
const platform = pgSchema('platform');

export const tenant = platform.table('tenant', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  isolationMode: text('isolation_mode', { enum: ['shared', 'dedicated'] }).notNull().default('shared'),
  status: text('status', { enum: ['active', 'suspended', 'soft_deleted'] }).notNull().default('active'),
  statusChangedAt: timestamp('status_changed_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
