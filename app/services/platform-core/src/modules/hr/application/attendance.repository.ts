import type { ErpContext, TxHandle } from '@erp/contracts';
import type { AttendanceEntry, AttendanceSettings, Punch } from '../domain/attendance';
import type { Shift } from '../domain/report';
import type { EmployeeStatus } from '../domain/hr';

/** What the caller may do over an employee's attendance: `me` is the caller's own active employee id, if any. */
export interface AttendanceAccess {
  /** hr.attendance.read or .manage scope covers the employee, or the employee reports directly to `me`. */
  read: boolean;
  /** hr.attendance.manage scope covers the employee. */
  manage: boolean;
  /** The employee's manager is `me`. */
  manages: boolean;
}
export type AttendanceRow = AttendanceEntry & AttendanceAccess;
export interface EntryFields {
  employeeId: string; clockIn: Date; clockOut: Date | null; timezone: string; workDate: string;
  source: 'clock' | 'manual'; note: string | null; punchIn: Punch; createdBy: string;
}

/** The attendance tables, always on an open tenant transaction (RLS picks the tenant). */
export interface AttendanceRepository {
  /** The tenant's settings; the defaults when none were saved. */
  settings(tx: TxHandle): Promise<AttendanceSettings>;
  saveSettings(tx: TxHandle, s: AttendanceSettings): Promise<AttendanceSettings>;

  /** The employee with the caller's access over them; undefined when not in the tenant. */
  employee(tx: TxHandle, ctx: ErpContext, me: string | null, id: string): Promise<(AttendanceAccess & { status: EmployeeStatus; timezone: string | null }) | undefined>;
  /** Locks the employee row (FOR NO KEY UPDATE) so their entries are checked and written one at a time. */
  lockEmployee(tx: TxHandle, id: string): Promise<EmployeeStatus | undefined>;

  /** Entries the caller may read, newest first; narrowed by id, employee and work dates (inclusive). */
  entries(tx: TxHandle, ctx: ErpContext, me: string | null, q: { id?: string; employeeId?: string; from?: string; to?: string }): Promise<AttendanceRow[]>;
  /** Which of these employees' attendance the caller may read. */
  readable(tx: TxHandle, ctx: ErpContext, me: string | null, employeeIds: string[]): Promise<Set<string>>;
  /** Raw shifts of these employees with work dates in [from, to]; no access filter (the caller checked it). */
  shifts(tx: TxHandle, employeeIds: string[], from: string, to: string): Promise<(Shift & { employeeId: string })[]>;
  /** The employee's open entry, if any. */
  openEntry(tx: TxHandle, employeeId: string): Promise<{ id: string; clockIn: Date } | undefined>;
  /** Whether another entry of the employee overlaps [clockIn, clockOut); an open entry runs to infinity. */
  overlaps(tx: TxHandle, employeeId: string, clockIn: Date, clockOut: Date | null, exceptId?: string): Promise<boolean>;
  /** HrConflict when the employee already has an open entry. */
  insert(tx: TxHandle, e: EntryFields): Promise<string>;
  /** Closes an open entry with a clock-out punch; false when it was no longer open (a concurrent change). */
  clockOut(tx: TxHandle, id: string, at: Date, punch: Punch): Promise<boolean>;
  /** A manager's correction: the entry becomes `manual`. */
  correct(tx: TxHandle, id: string, c: { clockIn: Date; clockOut: Date | null; workDate: string; note: string | null; by: string }): Promise<void>;
  remove(tx: TxHandle, id: string): Promise<void>;
}
export const ATTENDANCE_REPOSITORY = Symbol('ATTENDANCE_REPOSITORY');
