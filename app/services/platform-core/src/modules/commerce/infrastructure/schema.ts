import { char, integer, jsonb, numeric, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// The existing commerce tables (migrations/platform/0003, 0006). Packs are global (no tenant_id,
// no RLS); subscriptions are tenant-scoped (tenant_id on every row, FORCE ROW LEVEL SECURITY).
// Migrations stay the only way to change them.
const platform = pgSchema('platform');

export const pack = platform.table('pack', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const packVersion = platform.table('pack_version', {
  id: uuid('id').primaryKey().defaultRandom(),
  packId: uuid('pack_id').notNull(),
  version: integer('version').notNull(),
  price: numeric('price', { precision: 12, scale: 2 }),
  currency: char('currency', { length: 3 }),
  billingCycle: text('billing_cycle', { enum: ['monthly', 'yearly'] }).notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }),
});

export const packFeature = platform.table('pack_feature', {
  packVersionId: uuid('pack_version_id').notNull(),
  featureId: uuid('feature_id').notNull(),
}, (t) => [primaryKey({ columns: [t.packVersionId, t.featureId] })]);

// Append-only for erp_app (UPDATE and DELETE revoked).
export const packChangeAudit = platform.table('pack_change_audit', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorId: text('actor_id').notNull(),
  packId: uuid('pack_id').notNull(),
  packVersionId: uuid('pack_version_id'),
  action: text('action').notNull(),
  before: jsonb('before'),
  after: jsonb('after'),
  tenantsAffected: integer('tenants_affected').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});

export const subscription = platform.table('subscription', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().unique(),
  packVersionId: uuid('pack_version_id').notNull(),
  status: text('status', { enum: ['trialing', 'active', 'past_due', 'canceled'] }).notNull().default('active'),
  currentPeriodStart: timestamp('current_period_start', { withTimezone: true }).notNull(),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Append-only for erp_app (UPDATE and DELETE revoked).
export const subscriptionChange = platform.table('subscription_change', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  subscriptionId: uuid('subscription_id').notNull(),
  fromPackVersionId: uuid('from_pack_version_id'),
  toPackVersionId: uuid('to_pack_version_id').notNull(),
  proration: numeric('proration', { precision: 12, scale: 2 }).notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  actorId: text('actor_id').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});

// Global mirror of subscription (migration 0015), kept by a trigger: who is on which version, across tenants.
export const packSubscriber = platform.table('pack_subscriber', {
  tenantId: uuid('id').primaryKey(), // the tenant's id
  packVersionId: uuid('pack_version_id').notNull(),
});

// Read-only mirror of tenancy's tenant_directory (global, no RLS): the names and statuses of subscribers.
export const tenantDirectory = platform.table('tenant_directory', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  status: text('status', { enum: ['active', 'suspended', 'soft_deleted', 'provisioning'] }).notNull(),
});
