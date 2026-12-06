import { describe, expect, it } from 'vitest';
import { assertRanges, assertWeek, datesBetween, patternOn, planDay, plannedMinutes, weekday, weekStart } from './planning';

const r = (start: string, end: string) => ({ start, end });
const office = [...Array(5).fill([r('08:00', '12:00'), r('13:00', '17:00')]), [], []];

describe('planning rules', () => {
  it('ranges: sorted, valid, no overlap; a night range runs into the next day', () => {
    expect(assertRanges([r('13:00', '17:00'), r('08:00', '12:00')])).toEqual([r('08:00', '12:00'), r('13:00', '17:00')]);
    expect(() => assertRanges([r('08:00', '12:00'), r('11:00', '14:00')])).toThrow(/overlap/);
    expect(() => assertRanges([r('8:00', '12:00')])).toThrow(/HH:MM/);
    expect(() => assertRanges([r('09:00', '09:00')])).toThrow(/same time/);
    expect(plannedMinutes(assertRanges([r('22:00', '06:00')]))).toBe(480);
    // 22:00–10:00 next day would run past the 08:00 start of the same pattern day.
    expect(() => assertRanges([r('08:00', '12:00'), r('22:00', '10:00')])).toThrow(/midnight/);
  });

  it('weeks start on Monday; weekday is 0 for Monday', () => {
    expect(weekStart('2027-03-07')).toBe('2027-03-01'); // a Sunday
    expect(weekStart('2027-03-01')).toBe('2027-03-01');
    expect(weekday('2027-03-03')).toBe(2);
    expect(datesBetween('2027-02-27', '2027-03-02')).toEqual(['2027-02-27', '2027-02-28', '2027-03-01', '2027-03-02']);
    expect(() => assertWeek([[]])).toThrow(/seven/);
  });

  it('the pattern in force is the latest assignment started by that date', () => {
    const a = [{ startDate: '2027-01-01', patternId: 'A' }, { startDate: '2027-03-01', patternId: 'B' }];
    expect(patternOn(a, '2026-12-31')).toBeUndefined();
    expect(patternOn(a, '2027-02-28')?.patternId).toBe('A');
    expect(patternOn(a, '2027-03-01')?.patternId).toBe('B');
  });

  it('a day: confirmed snapshot, then override, then pattern', () => {
    expect(planDay('2027-03-01', { pattern: office })).toMatchObject({ source: 'pattern', minutes: 480, confirmed: false });
    expect(planDay('2027-03-06', { pattern: office })).toMatchObject({ source: 'pattern', minutes: 0 });
    expect(planDay('2027-03-01', { pattern: office, override: { ranges: [], note: 'training' } })).toMatchObject({ source: 'override', minutes: 0, note: 'training' });
    expect(planDay('2027-03-01', { pattern: office, confirmed: [r('09:00', '12:00')] })).toMatchObject({ source: 'confirmed', minutes: 180, confirmed: true });
    expect(planDay('2027-03-01', {})).toMatchObject({ source: 'none', ranges: [] });
  });
});
