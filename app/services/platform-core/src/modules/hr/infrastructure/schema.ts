import { date, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// The hr tables (migrations/hr/0001). Tenant-scoped: tenant_id on every row, FORCE ROW LEVEL
// SECURITY, composite FKs (tenant_id, x_id). Migrations stay the only way to change them.
const hr = pgSchema('hr');

export const department = hr.table('department', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  parentId: uuid('parent_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const employee = hr.table('employee', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id'),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  email: text('email').notNull(),
  jobTitle: text('job_title'),
  departmentId: uuid('department_id').notNull(),
  managerId: uuid('manager_id'),
  hireDate: date('hire_date').notNull(), // 'YYYY-MM-DD' string
  status: text('status', { enum: ['active', 'left'] }).notNull().default('active'),
  leftOn: date('left_on'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const contract = hr.table('contract', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
  type: text('type', { enum: ['permanent', 'fixed_term', 'internship', 'freelance'] }).notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
