import { boolean, date, inet, integer, jsonb, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// The hr tables (migrations/hr/0001–0004). Tenant-scoped: tenant_id on every row, FORCE ROW LEVEL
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

export const missionOrder = hr.table('mission_order', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
  destination: text('destination').notNull(),
  purpose: text('purpose').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  transportMode: text('transport_mode', { enum: ['company_car', 'personal_car', 'train', 'bus', 'plane', 'taxi', 'other'] }).notNull(),
  currency: text('currency').notNull().default('TND'),
  costTransport: numeric('cost_transport', { precision: 12, scale: 2 }),
  costAccommodation: numeric('cost_accommodation', { precision: 12, scale: 2 }),
  costMeals: numeric('cost_meals', { precision: 12, scale: 2 }),
  costOther: numeric('cost_other', { precision: 12, scale: 2 }),
  status: text('status', { enum: ['pending', 'approved', 'rejected', 'cancelled'] }).notNull().default('pending'),
  decidedBy: uuid('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionNote: text('decision_note'),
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
  lateGraceMinutes: integer('late_grace_minutes').notNull().default(5),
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

// migrations/hr/0004 (feature hr.planning). Ranges are jsonb, validated by the domain (assertRanges).
type Ranges = { start: string; end: string }[];

export const departmentManager = hr.table('department_manager', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  departmentId: uuid('department_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
});

export const workPattern = hr.table('work_pattern', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  week: jsonb('week').$type<Ranges[]>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const patternAssignment = hr.table('pattern_assignment', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
  patternId: uuid('pattern_id'),
  startDate: date('start_date').notNull(),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const planningOverride = hr.table('planning_override', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
  day: date('day').notNull(),
  ranges: jsonb('ranges').$type<Ranges>().notNull(),
  note: text('note'),
  updatedBy: uuid('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const planningWeek = hr.table('planning_week', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
  weekStart: date('week_start').notNull(),
  days: jsonb('days').$type<Ranges[]>().notNull(),
  timezone: text('timezone').notNull(),
  confirmedBy: uuid('confirmed_by').notNull(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }).notNull().defaultNow(),
});

export const planningLog = hr.table('planning_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
  weekStart: date('week_start').notNull(),
  action: text('action', { enum: ['confirm', 'reopen', 'override'] }).notNull(),
  day: date('day'),
  byUser: uuid('by_user').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});

// migrations/hr/0005 (report): one holiday per date.
export const holiday = hr.table('holiday', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  day: date('day').notNull(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
