import { describe, expect, it } from 'vitest';
import { assertAcyclic, assertContractDates, assertEmployed, assertEmployment, HrConflict, HrInvalid } from './hr';

// root ← a ← a1 ← a1x ; root ← b
const tree = new Map<string, string | null>([['root', null], ['a', 'root'], ['a1', 'a'], ['a1x', 'a1'], ['b', 'root']]);

describe('assertAcyclic', () => {
  it('allows moving under a sibling branch or to the top', () => {
    expect(() => assertAcyclic('a', 'b', tree, 'x')).not.toThrow();
    expect(() => assertAcyclic('a1', null, tree, 'x')).not.toThrow();
  });

  it('refuses itself and anything in its own subtree, at any depth', () => {
    for (const parent of ['a', 'a1', 'a1x']) expect(() => assertAcyclic('a', parent, tree, 'department')).toThrow(HrConflict);
    expect(() => assertAcyclic('root', 'a1x', tree, 'department')).toThrow('department would become its own ancestor');
  });

  it('ends on a cycle already in the data instead of looping', () => {
    const broken = new Map<string, string | null>([['p', 'q'], ['q', 'p']]);
    expect(() => assertAcyclic('z', 'p', broken, 'x')).not.toThrow();
  });
});

describe('contract dates', () => {
  it('fixed_term needs an end date; end never before start', () => {
    expect(() => assertContractDates({ type: 'fixed_term', startDate: '2026-01-01', endDate: null })).toThrow(HrInvalid);
    expect(() => assertContractDates({ type: 'permanent', startDate: '2026-01-02', endDate: '2026-01-01' })).toThrow(HrInvalid);
    expect(() => assertContractDates({ type: 'fixed_term', startDate: '2026-01-01', endDate: '2026-01-01' })).not.toThrow();
    expect(() => assertContractDates({ type: 'permanent', startDate: '2026-01-01', endDate: null })).not.toThrow();
  });
});

describe('employment', () => {
  it('left needs leftOn, on or after hire; active has none', () => {
    expect(() => assertEmployment({ status: 'left', leftOn: null, hireDate: '2026-01-01' })).toThrow(HrInvalid);
    expect(() => assertEmployment({ status: 'active', leftOn: '2026-02-01', hireDate: '2026-01-01' })).toThrow(HrInvalid);
    expect(() => assertEmployment({ status: 'left', leftOn: '2025-12-31', hireDate: '2026-01-01' })).toThrow(HrInvalid);
    expect(() => assertEmployment({ status: 'left', leftOn: '2026-01-01', hireDate: '2026-01-01' })).not.toThrow();
  });

  it('no new contract once left', () => {
    expect(() => assertEmployed({ status: 'left' })).toThrow(HrConflict);
    expect(() => assertEmployed({ status: 'active' })).not.toThrow();
  });
});
