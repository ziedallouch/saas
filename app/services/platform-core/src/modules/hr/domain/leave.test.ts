import { describe, expect, it } from 'vitest';
import { HrConflict, HrInvalid } from './hr';
import { assertTransition, assertWithinBalance, balance, cancellable, leavePeriod, workingDays } from './leave';

describe('working days', () => {
  it('counts Monday to Friday, both ends included', () => {
    expect(workingDays('2026-12-07', '2026-12-11')).toBe(5); // Mon–Fri
    expect(workingDays('2026-12-04', '2026-12-07')).toBe(2); // Fri–Mon
    expect(workingDays('2026-12-05', '2026-12-06')).toBe(0); // the weekend
    expect(workingDays('2026-12-01', '2026-12-31')).toBe(23);
    expect(workingDays('2028-02-28', '2028-03-01')).toBe(3); // across a leap day: Mon, Tue 29th, Wed
    expect(workingDays('2026-12-07', '2026-12-11', ['2026-12-08', '2026-12-12'])).toBe(4); // a weekday holiday counts, a Saturday one changes nothing
    expect(() => leavePeriod('2026-12-08', '2026-12-08', ['2026-12-08'])).toThrow('no working days');
  });

  it('a period must be ordered, within one year, and hold a working day', () => {
    expect(leavePeriod('2026-12-07', '2026-12-08')).toBe(2);
    expect(() => leavePeriod('2026-12-08', '2026-12-07')).toThrow(HrInvalid);
    expect(() => leavePeriod('2026-12-30', '2027-01-04')).toThrow('within one calendar year');
    expect(() => leavePeriod('2026-12-05', '2026-12-06')).toThrow('no working days');
  });
});

describe('balance', () => {
  it('remaining = allowance − taken − pending; a request beyond it is refused', () => {
    const b = balance(25, 10, 5.5);
    expect(b.remaining).toBe(9.5);
    expect(() => assertWithinBalance(9.5, b)).not.toThrow();
    expect(() => assertWithinBalance(10, b)).toThrow(HrConflict);
  });
});

describe('transitions', () => {
  const today = '2026-12-01';
  it('only pending is decided', () => {
    expect(() => assertTransition({ status: 'pending', startDate: '2026-01-01' }, 'approved', today)).not.toThrow();
    expect(() => assertTransition({ status: 'pending', startDate: '2026-01-01' }, 'rejected', today)).not.toThrow();
    for (const s of ['approved', 'rejected', 'cancelled'] as const) {
      expect(() => assertTransition({ status: s, startDate: '2027-01-01' }, 'approved', today)).toThrow(HrConflict);
    }
  });

  it('pending cancels any time; approved only before it starts; nothing else', () => {
    expect(cancellable('pending', '2020-01-01', today)).toBe(true);
    expect(cancellable('approved', '2026-12-02', today)).toBe(true);
    expect(cancellable('approved', today, today)).toBe(false);
    expect(cancellable('rejected', '2027-01-01', today)).toBe(false);
    expect(() => assertTransition({ status: 'cancelled', startDate: '2027-01-01' }, 'cancelled', today)).toThrow(HrConflict);
    expect(() => assertTransition({ status: 'pending', startDate: '2027-01-01' }, 'pending', today)).toThrow(HrConflict);
  });
});
