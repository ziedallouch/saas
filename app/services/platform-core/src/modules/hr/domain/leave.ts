// HR slice 2 (feature hr.leave): leave requests, decisions and balances. Pure rules only.
// Dates are ISO `YYYY-MM-DD` strings, so string order is date order.
import { HrConflict, HrInvalid } from './hr';

export interface LeaveType { id: string; name: string; paid: boolean; annualDays: number | null; createdAt: Date }
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export interface LeaveRequest {
  id: string; employeeId: string; employeeName: string; leaveTypeId: string; leaveTypeName: string;
  startDate: string; endDate: string; days: number; reason: string | null; status: LeaveStatus;
  decidedBy: string | null; decidedAt: Date | null; decisionNote: string | null; createdAt: Date;
}
export interface Balance { allowance: number; taken: number; pending: number; remaining: number }

/**
 * Monday to Friday between start and end, both included, except the tenant holidays given.
 * shortcut: not the employee's own work pattern; use hr.planning when a customer counts leave in planned days.
 */
export function workingDays(start: string, end: string, holidays: string[] = []): number {
  const off = new Set(holidays);
  let n = 0;
  for (let d = new Date(`${start}T00:00:00Z`); d <= new Date(`${end}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6 && !off.has(d.toISOString().slice(0, 10))) n++;
  }
  return n;
}

/** The working days a request covers; it must lie in one calendar year and cover at least one. */
export function leavePeriod(start: string, end: string, holidays: string[] = []): number {
  if (end < start) throw new HrInvalid('end date is before start date');
  if (start.slice(0, 4) !== end.slice(0, 4)) throw new HrInvalid('a leave request must lie within one calendar year; split it');
  const days = workingDays(start, end, holidays);
  if (!days) throw new HrInvalid('the period has no working days');
  return days;
}

export const balance = (allowance: number, taken: number, pending: number): Balance =>
  ({ allowance, taken, pending, remaining: allowance - taken - pending });

export function assertWithinBalance(days: number, b: Balance) {
  if (days > b.remaining) throw new HrConflict(`the request needs ${days} days but only ${b.remaining} remain`);
}

export const decidable = (status: LeaveStatus) => status === 'pending';
/** Pending can always be withdrawn; approved only before it starts (`today` is the caller's date, ISO). */
export const cancellable = (status: LeaveStatus, startDate: string, today: string) =>
  status === 'pending' || (status === 'approved' && startDate > today);

export function assertTransition(r: { status: LeaveStatus; startDate: string }, to: LeaveStatus, today: string) {
  const ok = to === 'cancelled' ? cancellable(r.status, r.startDate, today) : (to === 'approved' || to === 'rejected') && decidable(r.status);
  if (!ok) throw new HrConflict(`a ${r.status} request cannot become ${to}`);
}
