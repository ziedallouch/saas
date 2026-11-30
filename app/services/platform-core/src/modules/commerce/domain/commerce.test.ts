import type { FeatureRef } from '@erp/contracts';
import { describe, expect, it } from 'vitest';
import {
  assertDraft, assertNoDraft, assertPublishable, CommerceConflict, isSellable, removalDenied, unknownOrDeprecated, unmetPrerequisites,
} from './pack';
import { assertSameTerms, periodLength } from './subscription';

const f = (code: string, requires: string[] = [], status: FeatureRef['status'] = 'active'): FeatureRef =>
  ({ id: `id-${code}`, code, name: code, status, requires });
const FEATURES = [f('a.b'), f('hr.employee'), f('hr.old', [], 'deprecated'), f('hr.payroll', ['hr.employee']), f('hr.tax', ['hr.employee', 'hr.payroll'])];

describe('pack rules', () => {
  it('refuses to publish without a price', () => expect(() => assertPublishable({ price: null, features: ['a.b'] }, FEATURES)).toThrow('a version needs a price before it is published'));
  it('lists missing prerequisites', () => expect(unmetPrerequisites(['hr.payroll'], FEATURES)).toEqual(['hr.payroll requires hr.employee']));

  it('checks publish preconditions in order: price, composition, deprecation, prerequisites', () => {
    const publish = (features: string[]) => () => assertPublishable({ price: '1.00', features }, FEATURES);
    expect(publish([])).toThrow('a version needs at least one feature before it is published');
    expect(publish(['hr.old', 'hr.payroll'])).toThrow('deprecated features cannot be sold: hr.old');
    expect(publish(['hr.payroll'])).toThrow('missing prerequisites: hr.payroll requires hr.employee');
    expect(publish(['hr.payroll'])).toThrow(CommerceConflict);
    expect(publish(['hr.employee', 'hr.payroll'])).not.toThrow();
  });

  it('orders unmet prerequisites by feature, then by prerequisite', () =>
    expect(unmetPrerequisites(['hr.tax', 'a.b'], FEATURES)).toEqual(['hr.tax requires hr.employee', 'hr.tax requires hr.payroll']));

  it('names unknown or deprecated features once, in request order', () =>
    expect(unknownOrDeprecated(['hr.old', 'a.b', 'x.y', 'hr.old'], FEATURES)).toEqual(['hr.old', 'x.y']));

  it('one draft at a time, and a published version is frozen', () => {
    expect(() => assertNoDraft({ version: 2, publishedAt: null })).toThrow('version 2 is still a draft');
    expect(() => assertNoDraft({ version: 2, publishedAt: 'x' })).not.toThrow();
    expect(() => assertDraft({ version: 1, publishedAt: 'x' })).toThrow('version 1 is published and frozen; create a new draft');
    expect(() => assertDraft({ version: 1, publishedAt: null })).not.toThrow();
  });

  it('removing an active feature the pack sells today needs super-admin; a deprecated one does not', () => {
    expect(removalDenied(['a.b', 'hr.old', 'hr.employee'], ['hr.employee'], FEATURES, false)).toEqual(['a.b']);
    expect(removalDenied(['a.b'], ['hr.employee'], FEATURES, true)).toEqual([]);
    expect(removalDenied(['a.b'], ['a.b', 'hr.employee'], FEATURES, false)).toEqual([]);
  });

  it('sells only the latest published version', () => {
    expect(isSellable({ version: 2, publishedAt: 'x' }, 2)).toBe(true);
    expect(isSellable({ version: 1, publishedAt: 'x' }, 2)).toBe(false);
    expect(isSellable({ version: 3, publishedAt: null }, 2)).toBe(false);
  });
});

describe('subscription rules', () => {
  it('derives the period from the billing cycle', () => {
    expect(periodLength('monthly')).toBe('1 month');
    expect(periodLength('yearly')).toBe('1 year');
  });

  it('refuses a currency or billing cycle change', () => {
    const eur = { currency: 'EUR', billingCycle: 'monthly' };
    expect(() => assertSameTerms(eur, { currency: 'USD', billingCycle: 'monthly' })).toThrow('changing currency or billing cycle is not supported');
    expect(() => assertSameTerms(eur, { currency: 'EUR', billingCycle: 'yearly' })).toThrow(CommerceConflict);
    expect(() => assertSameTerms(eur, { ...eur })).not.toThrow();
  });
});
