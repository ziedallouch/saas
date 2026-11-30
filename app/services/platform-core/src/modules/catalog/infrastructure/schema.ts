import { integer, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// The existing catalog tables (migrations/platform/0003, 0007, 0008, 0011). Global: no
// tenant_id, no RLS. Migrations stay the only way to change them.
const platform = pgSchema('platform');

export const module = platform.table('module', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
});

export const feature = platform.table('feature', {
  id: uuid('id').primaryKey().defaultRandom(),
  moduleId: uuid('module_id').notNull(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  status: text('status', { enum: ['active', 'deprecated'] }).notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const featurePrerequisite = platform.table('feature_prerequisite', {
  featureId: uuid('feature_id').notNull(),
  requiresFeatureId: uuid('requires_feature_id').notNull(),
}, (t) => [primaryKey({ columns: [t.featureId, t.requiresFeatureId] })]);

export const permission = platform.table('permission', {
  code: text('code').primaryKey(),
  moduleId: uuid('module_id').notNull(),
  status: text('status', { enum: ['active', 'deprecated'] }).notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const navigationItem = platform.table('navigation_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  moduleId: uuid('module_id').notNull(),
  code: text('code').notNull(),
  label: text('label').notNull(),
  route: text('route').notNull(),
  featureId: uuid('feature_id').notNull(),
  permission: text('permission').notNull(),
  position: integer('position').notNull(),
});

export const systemRole = platform.table('system_role', {
  name: text('name').primaryKey(),
  moduleId: uuid('module_id').notNull(),
  permissions: text('permissions').array().notNull(),
  position: integer('position').notNull(),
});
