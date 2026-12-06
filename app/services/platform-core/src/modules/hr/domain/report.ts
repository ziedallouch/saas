// HR slice 3, step 3: presence against planning. Pure rules only; nothing here is stored.
// A holiday or approved leave plans 0 minutes, so any work on it is overtime. Punches compare with the
// planned local times in the zone the entry was punched in.
import { workedMinutes } from './attendance';
import { plannedMinutes, type Range, weekStart } from './planning';

export interface Shift { clockIn: Date; clockOut: Date | null; timezone: string; workDate: string }
export type DayStatus = 'off' | 'holiday' | 'leave' | 'present' | 'absent' | 'upcoming';
export interface ReportDay {
  date: string; status: DayStatus; holiday: string | null; ranges: Range[];
  planned: number; worked: number; overtime: number; late: number; early: number;
  /** An entry still open: it counts nothing yet. */
  open: boolean;
}
export interface ReportWeek { weekStart: string; planned: number; worked: number; overtime: number }
export interface ReportTotals {
  planned: number; worked: number; overtime: number; weeklyOvertime: number;
  lateDays: number; lateMinutes: number; earlyDays: number; earlyMinutes: number; absentDays: number; leaveDays: number;
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

/** Minutes from local midnight of `date` to `at` in zone `tz`; past midnight runs on (1500 = 01:00 next day). */
export function localMinutes(at: Date, date: string, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at).map((x) => [x.type, x.value]));
  const days = (Date.UTC(+p.year, +p.month - 1, +p.day) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000;
  return days * 1440 + +p.hour * 60 + +p.minute;
}

/** One employee's day. `ranges` sorted (assertRanges); `today` is the employee's local date. */
export function reportDay(o: {
  date: string; ranges: Range[]; shifts: Shift[]; holiday: string | null; leave: boolean; grace: number; today: string;
}): ReportDay {
  const excused = !!o.holiday || o.leave;
  const ranges = excused ? [] : o.ranges;
  const planned = plannedMinutes(ranges);
  const closed = o.shifts.filter((s) => s.clockOut);
  const open = closed.length < o.shifts.length;
  const worked = closed.reduce((n, s) => n + workedMinutes(s)!, 0);
  let late = 0, early = 0;
  if (planned && o.shifts.length) {
    const first = Math.min(...o.shifts.map((s) => localMinutes(s.clockIn, o.date, s.timezone)));
    const d = first - toMin(ranges[0].start);
    if (d > o.grace) late = d;
    if (!open) {
      const lastRange = ranges[ranges.length - 1];
      const end = toMin(lastRange.end) + (toMin(lastRange.end) > toMin(lastRange.start) ? 0 : 1440);
      const last = Math.max(...closed.map((s) => localMinutes(s.clockOut!, o.date, s.timezone)));
      if (end - last > o.grace) early = end - last;
    }
  }
  const status: DayStatus = o.holiday ? 'holiday' : o.leave ? 'leave' : o.shifts.length ? 'present'
    : planned ? (o.date < o.today ? 'absent' : 'upcoming') : 'off';
  return { date: o.date, status, holiday: o.holiday, ranges, planned, worked, overtime: Math.max(0, worked - planned), late, early, open };
}

/** Per ISO week of the days given (a period's first and last weeks may be partial). */
export function reportWeeks(days: ReportDay[]): ReportWeek[] {
  const weeks = new Map<string, ReportWeek>();
  for (const d of days) {
    const ws = weekStart(d.date);
    const w = weeks.get(ws) ?? { weekStart: ws, planned: 0, worked: 0, overtime: 0 };
    w.planned += d.planned;
    w.worked += d.worked;
    weeks.set(ws, w);
  }
  return [...weeks.values()].map((w) => ({ ...w, overtime: Math.max(0, w.worked - w.planned) }));
}

export function reportTotals(days: ReportDay[], weeks: ReportWeek[]): ReportTotals {
  const sum = (f: (d: ReportDay) => number) => days.reduce((n, d) => n + f(d), 0);
  return {
    planned: sum((d) => d.planned), worked: sum((d) => d.worked), overtime: sum((d) => d.overtime),
    weeklyOvertime: weeks.reduce((n, w) => n + w.overtime, 0),
    lateDays: sum((d) => +(d.late > 0)), lateMinutes: sum((d) => d.late),
    earlyDays: sum((d) => +(d.early > 0)), earlyMinutes: sum((d) => d.early),
    absentDays: sum((d) => +(d.status === 'absent')), leaveDays: sum((d) => +(d.status === 'leave')),
  };
}
