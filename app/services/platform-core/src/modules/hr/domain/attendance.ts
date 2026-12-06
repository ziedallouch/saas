// HR slice 3 (feature hr.attendance): presence. Pure rules only.
// A punch is an instant; the entry keeps the zone and local work date it had at clock-in, so neither a DST
// switch nor a later change of the employee's or tenant's zone moves it.
import { HrConflict, HrInvalid } from './hr';

export interface Location { latitude: number; longitude: number; accuracy: number | null }
export interface Punch { ip: string | null; location: Location | null }
export interface AttendanceSettings { timezone: string; requireLocation: boolean; lateGraceMinutes: number }
export interface AttendanceEntry {
  id: string; employeeId: string; employeeName: string; clockIn: Date; clockOut: Date | null; timezone: string; workDate: string;
  source: 'clock' | 'manual'; note: string | null; punchIn: Punch; punchOut: Punch | null;
  createdBy: string; createdAt: Date; updatedBy: string | null; updatedAt: Date | null;
}

export const DEFAULT_SETTINGS: AttendanceSettings = { timezone: 'Africa/Tunis', requireLocation: false, lateGraceMinutes: 5 };
const MAX_SHIFT_MS = 24 * 3600_000;

/** Whether `tz` is an IANA zone this runtime knows. */
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The local calendar date (ISO `YYYY-MM-DD`) of `at` in zone `tz`. */
export function localDate(at: Date, tz: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** The employee's own zone, else the tenant default. */
export const effectiveZone = (employeeZone: string | null, s: AttendanceSettings) => employeeZone ?? s.timezone;

/** Whole minutes between the punches; null while open. Instants, so a DST day still counts right. */
export const workedMinutes = (e: { clockIn: Date; clockOut: Date | null }) =>
  e.clockOut ? Math.round((e.clockOut.getTime() - e.clockIn.getTime()) / 60_000) : null;

export function assertLocation(location: Location | null, s: AttendanceSettings) {
  if (!location && s.requireLocation) throw new HrInvalid('this company requires your location to clock in or out; allow it in the browser');
}

/** A shift: out after in, at most 24 h, nothing in the future. `clockOut` null only for a live punch. */
export function assertShift(clockIn: Date, clockOut: Date | null, now: Date) {
  if (clockIn > now || (clockOut && clockOut > now)) throw new HrInvalid('a punch cannot be in the future');
  if (!clockOut) return;
  if (clockOut <= clockIn) throw new HrInvalid('clock-out must be after clock-in');
  if (clockOut.getTime() - clockIn.getTime() > MAX_SHIFT_MS) {
    throw new HrConflict('a shift cannot last more than 24 hours; ask your manager to correct the entry');
  }
}
