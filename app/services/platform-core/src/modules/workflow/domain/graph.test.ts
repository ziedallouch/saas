import { describe, expect, it } from 'vitest';
import type { Graph, WorkflowLevel, WorkflowState } from '@erp/contracts';
import { defaultGraph, validateGraph } from './graph';

const st = (key: string, name: string, to: WorkflowState['to'], fires: 'any' | 'all' = 'any'): WorkflowState => ({
  key, name, fires, comment: 'optional', to,
});
const lv = (key: string, name: string, states: WorkflowState[], over: Partial<WorkflowLevel> = {}): WorkflowLevel => ({
  key, name, sources: [{ kind: 'direct_manager' }], states, ...over,
});
const g = (levels: WorkflowLevel[]): Graph => ({ levels, settings: { ...defaultGraph().settings } });
const fin = () => [st('a', 'A', { kind: 'approved' })];

describe('validateGraph', () => {
  it('defaultGraph is valid', () => expect(validateGraph(defaultGraph())).toEqual([]));
  it('refuses: no level', () => expect(validateGraph(g([]))).toContain('a workflow needs at least one level'));
  it('refuses: level without source', () => {
    const e = validateGraph(g([
      lv('l1', 'L1', [st('a', 'A', { kind: 'level', level: 'l2' })]),
      lv('l2', 'L2', fin(), { sources: [] }),
    ]));
    expect(e).toContain('level "L2" needs at least one approver source');
  });
  it('refuses: level without state', () => {
    const e = validateGraph(g([lv('l1', 'L1', [st('a', 'A', { kind: 'level', level: 'l2' })]), lv('l2', 'L2', [])]));
    expect(e).toContain('level "L2" needs at least one state');
  });
  it('refuses: line to an unknown level', () => {
    const e = validateGraph(g([lv('l1', 'L1', [st('a', 'Approved', { kind: 'level', level: 'zz' })])]));
    expect(e).toContain('state "Approved" of "L1" goes to an unknown level');
  });
  it('refuses: unreachable level', () => {
    expect(validateGraph(g([lv('l1', 'L1', fin()), lv('l3', 'L3', fin())]))).toContain('level "L3" cannot be reached');
  });
  it('refuses: a level whose only exit is requester never reaches a final', () => {
    const e = validateGraph(g([
      lv('l1', 'L1', [st('a', 'A', { kind: 'level', level: 'l2' }), st('ok', 'OK', { kind: 'approved' })]),
      lv('l2', 'L2', [st('c', 'Correct', { kind: 'requester' })]),
    ]));
    expect(e).toEqual(['level "L2" never reaches a final decision']);
  });
  it('refuses: a level from which no final is reachable', () => {
    const e = validateGraph(g([
      lv('l1', 'L1', [st('a', 'A', { kind: 'level', level: 'l2' })]),
      lv('l2', 'L2', [st('b', 'B', { kind: 'level', level: 'l1' })]),
    ]));
    expect(e).toContain('level "L1" never reaches a final decision');
  });
  it('refuses: two "all" states on one level', () => {
    const e = validateGraph(g([lv('l1', 'L1', [st('a', 'A', { kind: 'approved' }, 'all'), st('b', 'B', { kind: 'refused' }, 'all')])]));
    expect(e).toContain('level "L1" has more than one "all" state');
  });
  it('refuses: duplicate keys, empty names, empty role/employee lists', () => {
    const e = validateGraph(g([
      lv('l1', 'L1', [st('a', 'A', { kind: 'approved' }), st('a', '', { kind: 'refused' })], {
        sources: [{ kind: 'roles', roleIds: [] }, { kind: 'employees', employeeIds: [] }],
      }),
      lv('l1', ' ', fin()),
    ]));
    expect(e).toEqual(expect.arrayContaining([
      'duplicate level key "l1"', 'duplicate state key "a" in "L1"', 'a state of "L1" has no name', 'a level has no name',
      'level "L1" has a roles source with no roles', 'level "L1" has an employees source with no employees',
    ]));
  });
  it('allows a correction loop with an exit', () => {
    expect(validateGraph(g([
      lv('l1', 'L1', [st('a', 'A', { kind: 'level', level: 'l2' })]),
      lv('l2', 'L2', [st('c', 'Correct', { kind: 'requester' }), st('ok', 'OK', { kind: 'approved' })]),
    ]))).toEqual([]);
  });
});
