import { boolean, date, inet, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// The hr tables (migrations/hr/0001–0003). Tenant-scoped: tenant_id on every row, FORCE ROW LEVEL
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
  timezone: text('timezone'), // IANA; null = the tenant default (hr.settings)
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

export const leaveType = hr.table('leave_type', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  paid: boolean('paid').notNull().default(true),
  annualDays: numeric('annual_days', { precision: 5, scale: 1 }), // a string from pg; null = no balance kept
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const leaveRequest = hr.table('leave_request', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
  leaveTypeId: uuid('leave_type_id').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  days: numeric('days', { precision: 5, scale: 1 }).notNull(),
  reason: text('reason'),
  status: text('status', { enum: ['pending', 'approved', 'rejected', 'cancelled'] }).notNull().default('pending'),
  decidedBy: uuid('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionNote: text('decision_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const settings = hr.table('settings', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().unique(),
  timezone: text('timezone').notNull(),
  requireLocation: boolean('require_location').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const attendanceEntry = hr.table('attendance_entry', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
  clockIn: timestamp('clock_in', { withTimezone: true }).notNull(),
  clockOut: timestamp('clock_out', { withTimezone: true }),
  timezone: text('timezone').notNull(),
  workDate: date('work_date').notNull(),
  source: text('source', { enum: ['clock', 'manual'] }).notNull(),
  note: text('note'),
  inIp: inet('in_ip'),
  inLatitude: numeric('in_latitude', { precision: 9, scale: 6 }),
  inLongitude: numeric('in_longitude', { precision: 9, scale: 6 }),
  inAccuracy: numeric('in_accuracy', { precision: 8, scale: 1 }),
  outIp: inet('out_ip'),
  outLatitude: numeric('out_latitude', { precision: 9, scale: 6 }),
  outLongitude: numeric('out_longitude', { precision: 9, scale: 6 }),
  outAccuracy: numeric('out_accuracy', { precision: 8, scale: 1 }),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
});
