import { AttendanceEntry } from '../hr.models';

/** An entry as the table shows it: times in the zone it was punched in, and the employee's total for that work day. */
export interface AttendanceRow extends AttendanceEntry { group: string; inTime: string; outTime: string; duration: string; dayTotal: string }

const time = (iso: string, timeZone: string) => new Intl.DateTimeFormat(undefined, { timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
export const hours = (minutes: number) => `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`;

export function toRows(entries: AttendanceEntry[]): AttendanceRow[] {
    const totals = new Map<string, number>();
    const key = (e: AttendanceEntry) => `${e.workDate} · ${e.employeeName}`;
    for (const e of entries) totals.set(key(e), (totals.get(key(e)) ?? 0) + (e.minutes ?? 0));
    return entries.map((e) => ({
        ...e, group: key(e), inTime: time(e.clockIn, e.timezone), outTime: e.clockOut ? time(e.clockOut, e.timezone) : '—',
        duration: e.minutes === null ? 'in progress' : hours(e.minutes), dayTotal: hours(totals.get(key(e))!)
    }));
}

const pad = (n: number) => String(n).padStart(2, '0');
const localDayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The browser's local date, ISO, `days` from today. */
export function localDay(days = 0): string {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return localDayOf(d);
}

/** An instant as a `datetime-local` value in the browser's zone, and back. */
export const toLocalInput = (iso: string) => {
    const d = new Date(iso);
    return `${localDayOf(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const fromLocalInput = (v: string) => new Date(v).toISOString();
