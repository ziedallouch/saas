import { expect, it } from 'vitest';
import { prorate } from './prorate';

const start = new Date('2026-11-01T00:00:00Z');
const end = new Date('2026-12-01T00:00:00Z'); // 30 days
const day = (n: number) => new Date(start.getTime() + n * 86_400_000);

it('charges an upgrade and credits a downgrade for the remaining share of the period', () => {
  expect(prorate('30.00', '60.00', start, end, day(10))).toBe('20.00'); // 30 × 20/30
  expect(prorate('60.00', '30.00', start, end, day(10))).toBe('-20.00');
  expect(prorate('30.00', '60.00', start, end, start)).toBe('30.00');
  expect(prorate('30.00', '60.00', start, end, end)).toBe('0.00');
});

it('rounds half away from zero to the cent, both directions', () => {
  expect(prorate('0.00', '0.05', start, end, day(15))).toBe('0.03'); // 2.5 cents
  expect(prorate('0.05', '0.00', start, end, day(15))).toBe('-0.03');
  expect(prorate('10.00', '20.00', start, end, day(29))).toBe('0.33'); // 33.33… cents
});

it('stays exact on large prices', () => {
  expect(prorate('0.00', '9999999999.99', start, end, start)).toBe('9999999999.99');
});

it('never charges for time outside the period', () => {
  expect(prorate('30.00', '60.00', start, end, day(40))).toBe('0.00');
  expect(prorate('30.00', '60.00', start, end, day(-5))).toBe('30.00');
});
