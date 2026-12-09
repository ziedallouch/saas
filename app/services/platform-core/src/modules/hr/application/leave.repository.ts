import type { ErpContext, TxHandle } from '@erp/contracts';
import type { EmployeeStatus } from '../domain/hr';
import type { LeaveRequest, LeaveStatus, LeaveType } from '../domain/leave';

/** What the caller may do over an employee's leave: `me` is the caller's own active employee id, if any. */
export interface LeaveAccess {
  /** hr.leave.read scope covers the employee, or the employee reports directly to `me`. */
  read: boolean;
  /** hr.leave.write scope covers the employee. */
  write: boolean;
  /** hr.leave.approve scope covers the employee. */
  approve: boolean;
  /** The employee's manager is `me`. */
  manages: boolean;
}
export type LeaveRow = LeaveRequest & LeaveAccess;
export type LeaveTypeFields = { name: string; paid: boolean; annualDays: number | null };

/**
 * The leave tables, always on an open tenant transaction (RLS picks the tenant). Numeric columns
 * come back as numbers. Writes throw HrInvalid on a missing reference and HrConflict on a duplicate.
 */
export interface LeaveRepository {
  /** Every leave type of the tenant, by name; `id` narrows to one. */
  types(tx: TxHandle, id?: string): Promise<LeaveType[]>;
  insertType(tx: TxHandle, t: LeaveTypeFields): Promise<LeaveType>;
  /** undefined when there is no such type. */
  updateType(tx: TxHandle, id: string, t: Partial<LeaveTypeFields>): Promise<LeaveType | undefined>;

  /** The employee with the caller's access over them; undefined when not in the tenant. */
  employee(tx: TxHandle, ctx: ErpContext, me: string | null, id: string): Promise<(LeaveAccess & { status: EmployeeStatus }) | undefined>;
  /** Locks the employee row (FOR NO KEY UPDATE) so their requests are checked and written one at a time. */
  lockEmployee(tx: TxHandle, id: string): Promise<EmployeeStatus | undefined>;

  /** Requests the caller may read, newest start first; `id` narrows to one; `alsoIds` are readable too (the workflow's approvers and deciders). */
  requests(tx: TxHandle, ctx: ErpContext, me: string | null, id?: string, alsoIds?: string[]): Promise<LeaveRow[]>;
  /** Whether a pending or approved request of the employee, other than `exceptId`, overlaps [start, end]. */
  overlaps(tx: TxHandle, employeeId: string, start: string, end: string, exceptId?: string): Promise<boolean>;
  /** Days approved (taken) and pending per leave type, for requests starting in `year`. */
  usage(tx: TxHandle, employeeId: string, year: number): Promise<Map<string, { taken: number; pending: number }>>;
  /** Tenant holiday dates in [start, end]. */
  holidays(tx: TxHandle, start: string, end: string): Promise<string[]>;
  /** Approved requests of these employees overlapping [from, to]. */
  approved(tx: TxHandle, employeeIds: string[], from: string, to: string): Promise<{ employeeId: string; startDate: string; endDate: string }[]>;
  insertRequest(tx: TxHandle, r: { employeeId: string; leaveTypeId: string; startDate: string; endDate: string; days: number; reason: string | null }): Promise<string>;
  /** Changes a pending request's period, type and reason; false when it is no longer pending. */
  updateRequest(tx: TxHandle, id: string, r: { leaveTypeId: string; startDate: string; endDate: string; days: number; reason: string | null }): Promise<boolean>;
  /** Employee name, type name and period of these requests, with no access filter (the workflow inbox decides who sees them). */
  summaries(tx: TxHandle, ids: string[]): Promise<{ id: string; employeeName: string; leaveTypeName: string; startDate: string; endDate: string }[]>;
  /** Moves the request from `from` to `to`; false when it was no longer `from` (a concurrent change). */
  setStatus(tx: TxHandle, id: string, from: LeaveStatus, to: LeaveStatus, decision?: { by: string; note: string | null }): Promise<boolean>;
}
export const LEAVE_REPOSITORY = Symbol('LEAVE_REPOSITORY');
