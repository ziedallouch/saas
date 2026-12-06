// HR slice 3, step 2 (feature hr.planning): the hours an employee is expected to work. Pure rules only.
// Planned hours are local wall time 'HH:MM'; a range whose end is not after its start runs into the next day
// and belongs to the day it starts (like punches). Dates are ISO `YYYY-MM-DD`.
import { HrInvalid } from './hr';

export interface Range { start: string; end: string }
/** Seven range lists, Monday first. */
export type Week = Range[][];
export interface WorkPattern { id: string; name: string; week: Week; createdAt: Date }
export interface Holiday { id: string; day: string; name: string }
export type DaySource = 'none' | 'pattern' | 'override' | 'confirmed';
export interface PlannedDay { date: string; ranges: Range[]; minutes: number; source: DaySource; note: string | null; confirmed: boolean }

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const span = (r: Range) => { const s = toMin(r.start), e = toMin(r.end); return [s, e > s ? e : e + 1440] as const; };

export const plannedMinutes = (ranges: Range[]) => ranges.reduce((n, r) => { const [s, e] = span(r); return n + e - s; }, 0);

/** Valid times, no empty range, no overlap within the day; returned sorted by start. */
export function assertRanges(ranges: Range[]): Range[] {
  for (const r of ranges) {
    if (!HHMM.test(r.start) || !HHMM.test(r.end)) throw new HrInvalid('times are HH:MM, from 00:00 to 23:59');
    if (r.start === r.end) throw new HrInvalid('a planned range cannot start and end at the same time');
  }
  const sorted = [...ranges].sort((a, b) => toMin(a.start) - toMin(b.start));
  for (let i = 1; i < sorted.length; i++) {
    if (toMin(sorted[i].start) < span(sorted[i - 1])[1]) throw new HrInvalid(`planned ranges overlap at ${sorted[i].start}`);
  }
  // Only the last range may run past midnight, and not into the first one's start of the next day.
  if (sorted.length && span(sorted[sorted.length - 1])[1] - 1440 > toMin(sorted[0].start)) throw new HrInvalid('planned ranges overlap across midnight');
  return sorted;
}

export function assertWeek(week: Week): Week {
  if (week.length !== 7) throw new HrInvalid('a pattern has seven days, Monday first');
  return week.map(assertRanges);
}

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => { const x = utc(d); x.setUTCDate(x.getUTCDate() + n); return iso(x); };
/** 0 for Monday … 6 for Sunday. */
export const weekday = (d: string) => (utc(d).getUTCDay() + 6) % 7;
export const weekStart = (d: string) => addDays(d, -weekday(d));
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The pattern in force on `date`: the latest assignment starting on or before it (assignments sorted by start). */
export function patternOn<T extends { startDate: string; patternId: string | null }>(assignments: T[], date: string): T | undefined {
  let found: T | undefined;
  for (const a of assignments) if (a.startDate <= date) found = a;
  return found;
}

/** A day as planned: the confirmed snapshot wins, then an override, then the pattern. */
export function planDay(date: string, o: {
  confirmed?: Range[]; override?: { ranges: Range[]; note: string | null }; pattern?: Week | null;
}): PlannedDay {
  const [ranges, source, note]: [Range[], DaySource, string | null] = o.confirmed
    ? [o.confirmed, 'confirmed', o.override?.note ?? null]
    : o.override ? [o.override.ranges, 'override', o.override.note]
      : o.pattern ? [o.pattern[weekday(date)], 'pattern', null] : [[], 'none', null];
  return { date, ranges, minutes: plannedMinutes(ranges), source, note, confirmed: !!o.confirmed };
}
