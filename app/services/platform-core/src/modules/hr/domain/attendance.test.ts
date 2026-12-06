import { describe, expect, it } from 'vitest';
import { assertLocation, assertShift, effectiveZone, isTimeZone, localDate, workedMinutes } from './attendance';

const at = (iso: string) => new Date(iso);

describe('attendance rules', () => {
  it('the work date is the local date at clock-in, in the zone given', () => {
    // 23:30 UTC on 1 March is already 2 March in Tunis (UTC+1) and still 1 March in New York.
    expect(localDate(at('2027-03-01T23:30:00Z'), 'Africa/Tunis')).toBe('2027-03-02');
    expect(localDate(at('2027-03-01T23:30:00Z'), 'America/New_York')).toBe('2027-03-01');
    expect(localDate(at('2027-03-01T23:30:00Z'), 'UTC')).toBe('2027-03-01');
  });

  it('worked minutes are instants apart, so a DST night counts its real length', () => {
    // Paris springs forward 2027-03-28 02:00 → 03:00: 22:00 to 06:00 local is 7 hours, not 8.
    expect(workedMinutes({ clockIn: at('2027-03-27T21:00:00Z'), clockOut: at('2027-03-28T04:00:00Z') })).toBe(420);
    expect(workedMinutes({ clockIn: at('2027-03-27T21:00:00Z'), clockOut: null })).toBeNull();
  });

  it('zones: IANA names only; the employee zone wins over the tenant default', () => {
    expect(isTimeZone('Africa/Tunis')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
    expect(effectiveZone(null, { timezone: 'Africa/Tunis', requireLocation: false, lateGraceMinutes: 5 })).toBe('Africa/Tunis');
    expect(effectiveZone('Europe/Paris', { timezone: 'Africa/Tunis', requireLocation: false, lateGraceMinutes: 5 })).toBe('Europe/Paris');
  });

  it('shifts: ordered, at most 24 h, never in the future', () => {
    const now = at('2027-03-02T12:00:00Z');
    expect(() => assertShift(at('2027-03-02T08:00:00Z'), null, now)).not.toThrow();
    expect(() => assertShift(at('2027-03-02T08:00:00Z'), at('2027-03-02T07:00:00Z'), now)).toThrow(/after/);
    expect(() => assertShift(at('2027-03-01T08:00:00Z'), at('2027-03-02T08:00:01Z'), now)).toThrow(/24 hours/);
    expect(() => assertShift(at('2027-03-02T13:00:00Z'), null, now)).toThrow(/future/);
  });

  it('location is refused only when the tenant requires it', () => {
    expect(() => assertLocation(null, { timezone: 'UTC', requireLocation: false, lateGraceMinutes: 5 })).not.toThrow();
    expect(() => assertLocation(null, { timezone: 'UTC', requireLocation: true, lateGraceMinutes: 5 })).toThrow(/location/);
    expect(() => assertLocation({ latitude: 36.8, longitude: 10.2, accuracy: 20 }, { timezone: 'UTC', requireLocation: true, lateGraceMinutes: 5 })).not.toThrow();
  });
});
