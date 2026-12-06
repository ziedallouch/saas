import { describe, expect, it } from 'vitest';
import { localMinutes, reportDay, reportTotals, reportWeeks } from './report';

const r = (start: string, end: string) => ({ start, end });
const office = [r('08:00', '12:00'), r('13:00', '17:00')];
const TZ = 'Africa/Tunis'; // UTC+1, no DST
const shift = (date: string, inT: string, outT: string | null, timezone = TZ) => ({
  clockIn: new Date(`${date}T${inT}:00+01:00`), clockOut: outT ? new Date(`${outT.includes('T') ? outT : `${date}T${outT}`}:00+01:00`) : null, timezone, workDate: date,
});
const base = { date: '2027-03-01', ranges: office, holiday: null, leave: false, grace: 5, today: '2027-03-10' };

describe('report rules', () => {
  it('local minutes run past midnight and follow the punch zone', () => {
    expect(localMinutes(new Date('2027-03-01T07:30:00Z'), '2027-03-01', TZ)).toBe(8 * 60 + 30);
    expect(localMinutes(new Date('2027-03-01T23:30:00Z'), '2027-03-01', TZ)).toBe(1440 + 30);
    expect(localMinutes(new Date('2027-03-01T07:30:00Z'), '2027-03-01', 'UTC')).toBe(7 * 60 + 30);
  });

  it('on time within the grace, late and early beyond it, overtime above the plan', () => {
    const ok = reportDay({ ...base, shifts: [shift(base.date, '08:04', '12:00'), shift(base.date, '13:00', '16:56')] });
    expect(ok).toMatchObject({ status: 'present', planned: 480, worked: 472, late: 0, early: 0, overtime: 0 });
    const bad = reportDay({ ...base, shifts: [shift(base.date, '08:20', '16:30')] });
    expect(bad).toMatchObject({ late: 20, early: 30, worked: 490, overtime: 10 });
  });

  it('absent only in the past; holiday and leave plan nothing, work on them is overtime', () => {
    expect(reportDay({ ...base, shifts: [] }).status).toBe('absent');
    expect(reportDay({ ...base, today: '2027-03-01', shifts: [] }).status).toBe('upcoming');
    expect(reportDay({ ...base, ranges: [], shifts: [] }).status).toBe('off');
    expect(reportDay({ ...base, holiday: 'Spring', shifts: [] })).toMatchObject({ status: 'holiday', planned: 0 });
    expect(reportDay({ ...base, leave: true, shifts: [shift(base.date, '09:00', '11:00')] })).toMatchObject({ status: 'leave', overtime: 120, late: 0 });
  });

  it('a night shift ending the next morning; an open entry counts nothing yet', () => {
    const night = reportDay({ ...base, ranges: [r('22:00', '06:00')], shifts: [shift(base.date, '22:00', '2027-03-02T05:30')] });
    expect(night).toMatchObject({ planned: 480, worked: 450, early: 30, late: 0 });
    expect(reportDay({ ...base, shifts: [shift(base.date, '08:30', null)] })).toMatchObject({ open: true, worked: 0, late: 30, early: 0 });
  });

  it('weekly overtime nets the week; totals add up', () => {
    const days = [
      reportDay({ ...base, shifts: [shift(base.date, '08:00', '18:00')] }), // +120
      reportDay({ ...base, date: '2027-03-02', shifts: [shift('2027-03-02', '08:00', '15:00')] }), // −60, early 120
      reportDay({ ...base, date: '2027-03-03', shifts: [] }), // absent
    ];
    const weeks = reportWeeks(days);
    expect(weeks).toEqual([{ weekStart: '2027-03-01', planned: 1440, worked: 1020, overtime: 0 }]);
    expect(reportTotals(days, weeks)).toMatchObject({ overtime: 120, weeklyOvertime: 0, earlyDays: 1, earlyMinutes: 120, absentDays: 1 });
  });
});
