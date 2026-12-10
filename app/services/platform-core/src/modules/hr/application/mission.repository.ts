import type { ErpContext, TxHandle } from '@erp/contracts';
import type { EmployeeStatus } from '../domain/hr';

export type MissionStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export interface MissionOrder {
  id: string; employeeId: string; employeeName: string; destination: string; purpose: string; startDate: string; endDate: string;
  status: MissionStatus; decidedBy: string | null; decidedAt: Date | null; decisionNote: string | null; createdAt: Date;
}
/** The caller's access over an employee's missions: hr.mission.read scope or their direct manager; hr.mission.write scope. */
export interface MissionAccess { read: boolean; write: boolean }
export type MissionRow = MissionOrder & MissionAccess;
export type MissionFields = { destination: string; purpose: string; startDate: string; endDate: string };

/** The mission table, always on an open tenant transaction (RLS picks the tenant). */
export interface MissionRepository {
  /** The employee with the caller's access over them; undefined when not in the tenant. */
  employee(tx: TxHandle, ctx: ErpContext, me: string | null, id: string): Promise<(MissionAccess & { status: EmployeeStatus }) | undefined>;
  /** Locks the employee row so their missions are checked and written one at a time. */
  lockEmployee(tx: TxHandle, id: string): Promise<EmployeeStatus | undefined>;
  /** Missions the caller may read, newest start first; `id` narrows to one; `alsoIds` are readable too (the workflow's approvers and deciders). */
  missions(tx: TxHandle, ctx: ErpContext, me: string | null, id?: string, alsoIds?: string[]): Promise<MissionRow[]>;
  /** Whether a pending or approved mission of the employee, other than `exceptId`, overlaps [start, end]. */
  overlaps(tx: TxHandle, employeeId: string, start: string, end: string, exceptId?: string): Promise<boolean>;
  insert(tx: TxHandle, m: MissionFields & { employeeId: string }): Promise<string>;
  /** Changes a pending mission; false when it is no longer pending. */
  update(tx: TxHandle, id: string, m: MissionFields): Promise<boolean>;
  /** Employee name, destination and period, with no access filter (the workflow inbox decides who sees them). */
  summaries(tx: TxHandle, ids: string[]): Promise<{ id: string; employeeName: string; destination: string; startDate: string; endDate: string }[]>;
  /** Moves the mission from `from` to `to`; false when it was no longer `from`. */
  setStatus(tx: TxHandle, id: string, from: MissionStatus, to: MissionStatus, decision?: { by: string; note: string | null }): Promise<boolean>;
}
export const MISSION_REPOSITORY = Symbol('MISSION_REPOSITORY');
