import { describe, expect, it } from 'vitest';
import type { Graph, WorkflowLevel } from '@erp/contracts';
import { enter, choose, mayWithdraw, WorkflowConflict, WorkflowDenied } from './flow';
import type { LevelApprovers } from './approvers';

const lvl: WorkflowLevel = {
  key: 'l1', name: 'Approval', sources: [{ kind: 'direct_manager' }],
  states: [
    { key: 'approved', name: 'Approved', fires: 'all', comment: 'optional', to: { kind: 'approved' } },
    { key: 'quick', name: 'Quick', fires: 'any', comment: 'optional', to: { kind: 'level', level: 'l2' } },
    { key: 'refused', name: 'Refused', fires: 'any', comment: 'required', to: { kind: 'refused' } },
  ],
};
const one = ['a'];
const two = ['a', 'b'];

describe('choose', () => {
  it('any state fires on the first choice', () => {
    expect(choose(lvl, 'quick', 'a', null, two, [])).toEqual({ fired: true, to: { kind: 'level', level: 'l2' } });
  });
  it('all state waits for every current approver', () => {
    expect(choose(lvl, 'approved', 'a', null, two, [])).toEqual({ fired: false });
    expect(choose(lvl, 'approved', 'b', null, two, [{ actor: 'a', state: 'approved' }])).toEqual({ fired: true, to: { kind: 'approved' } });
  });
  it('ignores prior choices by users who are no longer approvers', () => {
    expect(choose(lvl, 'approved', 'b', null, two, [{ actor: 'gone', state: 'approved' }])).toEqual({ fired: false });
  });
  it('an any state fires over a half-done all state', () => {
    expect(choose(lvl, 'refused', 'b', 'no', two, [{ actor: 'a', state: 'approved' }])).toEqual({ fired: true, to: { kind: 'refused' } });
  });
  it('a second choice by the same approver is refused', () => {
    expect(() => choose(lvl, 'approved', 'a', null, two, [{ actor: 'a', state: 'approved' }]))
      .toThrowError(new WorkflowDenied('you already chose at this level'));
  });
  it('comment required', () => {
    expect(() => choose(lvl, 'refused', 'a', null, one, [])).toThrowError(new WorkflowDenied('a comment is required for "Refused"'));
    expect(() => choose(lvl, 'refused', 'a', '   ', one, [])).toThrow(WorkflowDenied);
  });
  it('a non-approver is refused', () => {
    expect(() => choose(lvl, 'quick', 'z', null, one, [])).toThrow(WorkflowDenied);
  });
  it('an unknown state is a conflict', () => {
    expect(() => choose(lvl, 'nope', 'a', null, one, [])).toThrow(WorkflowConflict);
  });
});

const lv = (key: string, first: WorkflowLevel['states'][0]['to']): WorkflowLevel => ({
  key, name: key.toUpperCase(), sources: [],
  states: [{ key: 'p', name: 'Pass', fires: 'any', comment: 'optional', to: first }],
});
const g = (levels: WorkflowLevel[]): Graph =>
  ({ levels, settings: { selfOnly: 'skip', fallback: null, resubmit: 'first', withdraw: 'until_final' } });
const ok = (users: string[] = ['a']): LevelApprovers => ({ users, via: 'sources' });

describe('enter', () => {
  it('a level with approvers lands there', () => {
    expect(enter(g([lv('l1', { kind: 'approved' })]), { kind: 'level', level: 'l1' }, () => ok())).toEqual({ kind: 'level', level: 'l1' });
  });
  it('terminal destinations are returned as-is', () => {
    expect(enter(g([lv('l1', { kind: 'approved' })]), { kind: 'requester' }, () => ok())).toEqual({ kind: 'requester' });
  });
  it('skip follows the first state', () => {
    const gr = g([lv('l1', { kind: 'level', level: 'l2' }), lv('l2', { kind: 'approved' })]);
    const r = (k: string): LevelApprovers => (k === 'l1' ? { users: [], why: 'self_only_skip' } : ok());
    expect(enter(gr, { kind: 'level', level: 'l1' }, r)).toEqual({ kind: 'level', level: 'l2' });
  });
  it('skip chain ending in approved returns approved', () => {
    const gr = g([lv('l1', { kind: 'approved' })]);
    expect(enter(gr, { kind: 'level', level: 'l1' }, () => ({ users: [], why: 'self_only_skip' }))).toEqual({ kind: 'approved' });
  });
  it('skip loop is refused', () => {
    const gr = g([lv('l1', { kind: 'level', level: 'l2' }), lv('l2', { kind: 'level', level: 'l1' })]);
    expect(() => enter(gr, { kind: 'level', level: 'l1' }, () => ({ users: [], why: 'self_only_skip' })))
      .toThrowError(new WorkflowConflict('level "L1" is skipped in a loop'));
  });
  it('blocked level throws the exact message', () => {
    const gr = g([lv('l1', { kind: 'approved' })]);
    const to = { kind: 'level', level: 'l1' } as const;
    expect(() => enter(gr, to, () => ({ users: [], why: 'nobody' }))).toThrowError(new WorkflowConflict('level "L1" has no approver for this request'));
    expect(() => enter(gr, to, () => ({ users: [], why: 'self_only_block' }))).toThrowError(new WorkflowConflict('level "L1": the requester or whoever filed the request is its only approver'));
  });
  it('an unknown level is a conflict', () => {
    expect(() => enter(g([]), { kind: 'level', level: 'x' }, () => ok())).toThrow(WorkflowConflict);
  });
});

describe('mayWithdraw', () => {
  it.each([
    ['before_first_decision', 'in_progress', false, true],
    ['before_first_decision', 'in_progress', true, false],
    ['before_first_decision', 'returned', false, true],
    ['until_final', 'returned', true, true],
    ['until_final', 'in_progress', true, true],
    ['until_final', 'approved', false, false],
    ['until_final', 'withdrawn', false, false],
    ['never', 'in_progress', false, false],
  ] as const)('%s x %s (choice %s) = %s', (s, status, any, want) => {
    expect(mayWithdraw(s, status, any)).toBe(want);
  });
});
