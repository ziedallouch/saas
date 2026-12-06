import { TimeRange } from '../hr.models';

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** '08:00–12:00, 13:00–17:00'; empty for a day off. */
export const formatRanges = (ranges: TimeRange[]) => ranges.map((r) => `${r.start}–${r.end}`).join(', ');

/**
 * Parses '08:00-12:00, 13:00-17:00' (dash or en dash; '8:00' accepted). Empty text: not working.
 * Returns an error message instead of ranges when a part is unreadable; the backend checks overlaps.
 */
export function parseRanges(text: string): TimeRange[] | string {
    const parts = text.split(/[,;]/).map((p) => p.trim()).filter(Boolean);
    const out: TimeRange[] = [];
    for (const p of parts) {
        const m = /^(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})$/.exec(p);
        if (!m || +m[1] > 23 || +m[3] > 23 || +m[2] > 59 || +m[4] > 59) return `"${p}" is not a time range like 08:00-12:00`;
        out.push({ start: `${m[1].padStart(2, '0')}:${m[2]}`, end: `${m[3].padStart(2, '0')}:${m[4]}` });
    }
    return out;
}

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => { const x = utc(d); x.setUTCDate(x.getUTCDate() + n); return iso(x); };
export const mondayOf = (d: string) => addDays(d, -((utc(d).getUTCDay() + 6) % 7));
/** First and last day of the month containing `d`. */
export function monthOf(d: string): [string, string] {
    const x = utc(d);
    return [iso(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1))), iso(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)))];
}
export const monthLabel = (d: string) => new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(utc(d));
export const dayLabel = (d: string) => new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(utc(d));
