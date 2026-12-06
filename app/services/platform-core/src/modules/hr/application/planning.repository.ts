import type { ErpContext, TxHandle } from '@erp/contracts';
import type { EmployeeStatus } from '../domain/hr';
import type { Holiday, Range, Week, WorkPattern } from '../domain/planning';

/** What the caller may do over an employee's planning: `me` is the caller's own active employee id, if any. */
export interface PlanningAccess {
  /** hr.planning.read scope covers the employee, or `head`. */
  read: boolean;
  /** hr.planning.write scope covers the employee. */
  write: boolean;
  /** hr.planning.approve scope covers the employee. */
  approve: boolean;
  /** `me` manages the employee's department or one above it. */
  head: boolean;
}
export interface PlanningPerson extends PlanningAccess {
  id: string; name: string; departmentId: string; status: EmployeeStatus; timezone: string | null;
}
export interface Assignment { id: string; employeeId: string; patternId: string | null; patternName: string | null; startDate: string; createdAt: Date }
export interface Override { employeeId: string; day: string; ranges: Range[]; note: string | null; updatedBy: string; updatedAt: Date }
export interface ConfirmedWeek { employeeId: string; weekStart: string; days: Range[][]; timezone: string; confirmedBy: string; confirmedAt: Date }

/** The planning tables, always on an open tenant transaction (RLS picks the tenant). */
export interface PlanningRepository {
  patterns(tx: TxHandle, id?: string): Promise<WorkPattern[]>;
  /** HrConflict on a duplicate name. */
  insertPattern(tx: TxHandle, p: { name: string; week: Week }): Promise<WorkPattern>;
  updatePattern(tx: TxHandle, id: string, p: { name?: string; week?: Week }): Promise<WorkPattern | undefined>;
  /** HrConflict while an assignment uses it. */
  deletePattern(tx: TxHandle, id: string): Promise<boolean>;

  /** Employees the caller may read, by name; narrowed to one department's members or one employee. */
  people(tx: TxHandle, ctx: ErpContext, me: string | null, q: { departmentId?: string; employeeId?: string }): Promise<PlanningPerson[]>;
  /** Assignments of these employees, oldest first. */
  assignments(tx: TxHandle, employeeIds: string[]): Promise<Assignment[]>;
  assignment(tx: TxHandle, id: string): Promise<Assignment | undefined>;
  /** Replaces the employee's assignment starting that day, if any; HrInvalid on an unknown pattern. */
  assign(tx: TxHandle, a: { employeeId: string; patternId: string | null; startDate: string; by: string }): Promise<string>;
  unassign(tx: TxHandle, id: string): Promise<void>;
  overrides(tx: TxHandle, employeeIds: string[], from: string, to: string): Promise<Override[]>;
  setOverride(tx: TxHandle, o: { employeeId: string; day: string; ranges: Range[]; note: string | null; by: string }): Promise<void>;
  clearOverride(tx: TxHandle, employeeId: string, day: string): Promise<void>;
  /** Confirmed weeks of these employees starting in [fromWeek, toWeek]. */
  weeks(tx: TxHandle, employeeIds: string[], fromWeek: string, toWeek: string): Promise<ConfirmedWeek[]>;
  confirmWeek(tx: TxHandle, w: { employeeId: string; weekStart: string; days: Range[][]; timezone: string; by: string }): Promise<void>;
  /** Replaces one day of a confirmed week (index 0 = Monday). */
  setConfirmedDay(tx: TxHandle, employeeId: string, weekStart: string, index: number, ranges: Range[]): Promise<void>;
  reopenWeek(tx: TxHandle, employeeId: string, weekStart: string): Promise<boolean>;
  /** Tenant holidays in [from, to], by date. */
  holidays(tx: TxHandle, from: string, to: string): Promise<Holiday[]>;
  /** HrConflict when the date already has one. */
  insertHoliday(tx: TxHandle, h: { day: string; name: string }): Promise<Holiday>;
  deleteHoliday(tx: TxHandle, id: string): Promise<boolean>;
  log(tx: TxHandle, e: { employeeId: string; weekStart: string; action: 'confirm' | 'reopen' | 'override'; day?: string; by: string }): Promise<void>;
}
export const PLANNING_REPOSITORY = Symbol('PLANNING_REPOSITORY');
