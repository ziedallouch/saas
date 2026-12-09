import { describe, expect, it } from 'vitest';
import type { Source, WorkflowSettings } from '@erp/contracts';
import { levelApprovers, named, type Facts } from './approvers';

const facts = (over: Partial<Facts> = {}): Facts => ({
  requester: { employeeId: 'e-req', userId: 'u-req', managerUserId: 'u-dm' },
  chain: [
    { departmentId: 'prod', managerEmployeeId: 'e-pm', managerUserId: 'u-pm' },
    { departmentId: 'root', managerEmployeeId: 'e-ceo', managerUserId: 'u-ceo' },
  ],
  permissionHolders: [], roleMembers: [], employeeUsers: {}, ...over,
});
const settings = (over: Partial<WorkflowSettings> = {}): WorkflowSettings =>
  ({ selfOnly: 'escalate', fallback: null, resubmit: 'first', withdraw: 'until_final', ...over });
const DM: Source = { kind: 'direct_manager' };
const DEPT: Source = { kind: 'department_manager' };
const PERM: Source = { kind: 'approve_permission' };

describe('named', () => {
  it('direct manager and department manager are combined', () =>
    expect([...named([DM, DEPT], facts())].sort()).toEqual(['u-dm', 'u-pm']));
  it('department manager is the nearest one up the tree', () => {
    const f = facts({ chain: [
      { departmentId: 'prod', managerEmployeeId: null, managerUserId: null },
      { departmentId: 'root', managerEmployeeId: 'e-ceo', managerUserId: 'u-ceo' },
    ] });
    expect([...named([DEPT], f)]).toEqual(['u-ceo']);
  });
  it("requester who manages their department gets the parent department's manager", () => {
    const f = facts({ chain: [
      { departmentId: 'prod', managerEmployeeId: 'e-req', managerUserId: 'u-req' },
      { departmentId: 'root', managerEmployeeId: 'e-ceo', managerUserId: 'u-ceo' },
    ] });
    expect([...named([DEPT], f)]).toEqual(['u-ceo']);
  });
  it('department scope covers the subtree only', () => {
    const f = facts({ permissionHolders: [
      { userId: 'u-prod', scope: 'department', departmentId: 'prod' },
      { userId: 'u-eng', scope: 'department', departmentId: 'eng' },
      { userId: 'u-none', scope: 'department', departmentId: null },
      { userId: 'u-self', scope: 'self', departmentId: 'prod' },
      { userId: 'u-all', scope: 'tenant', departmentId: null },
    ] });
    expect([...named([PERM], f)].sort()).toEqual(['u-all', 'u-prod']);
  });
  it('a role member without a covering approve permission is not eligible', () => {
    const f = facts({
      roleMembers: [{ userId: 'u-a', roleId: 'r1' }, { userId: 'u-b', roleId: 'r1' }, { userId: 'u-c', roleId: 'r2' }],
      permissionHolders: [{ userId: 'u-a', scope: 'tenant', departmentId: null }],
    });
    expect([...named([{ kind: 'roles', roleIds: ['r1'] }], f)]).toEqual(['u-a']);
  });
  it('approvers without a login are not eligible', () => {
    const f = facts({ employeeUsers: { e1: null, e2: 'u-2' } });
    expect([...named([{ kind: 'employees', employeeIds: ['e1', 'e2', 'e3'] }], f)]).toEqual(['u-2']);
  });
});

describe('department_manager edge cases', () => {
  it('requester managing two departments up the chain names the next manager up', () => {
    const f = facts({ chain: [
      { departmentId: 'a', managerEmployeeId: 'e-req', managerUserId: 'u-req' },
      { departmentId: 'b', managerEmployeeId: 'e-req', managerUserId: 'u-req' },
      { departmentId: 'root', managerEmployeeId: 'e-ceo', managerUserId: 'u-ceo' },
    ] });
    expect([...named([DEPT], f)]).toEqual(['u-ceo']);
  });
  it('nearest manager without a login: names nobody, does not climb', () => {
    const f = facts({ chain: [
      { departmentId: 'a', managerEmployeeId: 'e-x', managerUserId: null },
      { departmentId: 'root', managerEmployeeId: 'e-ceo', managerUserId: 'u-ceo' },
    ] });
    expect(named([DEPT], f).size).toBe(0);
  });
});

describe('levelApprovers', () => {
  it('removes the requester at every level', () => {
    const f = facts({ permissionHolders: [
      { userId: 'u-req', scope: 'tenant', departmentId: null },
      { userId: 'u-hr', scope: 'tenant', departmentId: null },
    ] });
    expect(levelApprovers([PERM], settings(), f)).toEqual({ users: ['u-hr'], via: 'sources' });
  });
  it("self only + escalate → the requester's direct manager, via 'escalated'", () => {
    const f = facts({ permissionHolders: [{ userId: 'u-req', scope: 'tenant', departmentId: null }] });
    expect(levelApprovers([PERM], settings(), f)).toEqual({ users: ['u-dm'], via: 'escalated' });
  });
  it('self only + escalate falls back to the department manager rule', () => {
    const f = facts({
      requester: { employeeId: 'e-req', userId: 'u-req', managerUserId: null },
      permissionHolders: [{ userId: 'u-req', scope: 'tenant', departmentId: null }],
    });
    expect(levelApprovers([PERM], settings(), f)).toEqual({ users: ['u-pm'], via: 'escalated' });
  });
  it("self only + escalate with no manager anywhere → why 'self_only_block'", () => {
    const f = facts({
      requester: { employeeId: 'e-req', userId: 'u-req', managerUserId: null },
      chain: [{ departmentId: 'prod', managerEmployeeId: null, managerUserId: null }],
      permissionHolders: [{ userId: 'u-req', scope: 'tenant', departmentId: null }],
    });
    expect(levelApprovers([PERM], settings(), f)).toEqual({ users: [], why: 'self_only_block' });
  });
  it("self only + skip → why 'self_only_skip'; block → 'self_only_block'", () => {
    const f = facts({ permissionHolders: [{ userId: 'u-req', scope: 'tenant', departmentId: null }] });
    expect(levelApprovers([PERM], settings({ selfOnly: 'skip' }), f)).toEqual({ users: [], why: 'self_only_skip' });
    expect(levelApprovers([PERM], settings({ selfOnly: 'block' }), f)).toEqual({ users: [], why: 'self_only_block' });
  });
  it('fallback is not applied in the self-only case', () => {
    const f = facts({ permissionHolders: [{ userId: 'u-req', scope: 'tenant', departmentId: null }] });
    expect(levelApprovers([PERM], settings({ selfOnly: 'skip', fallback: [DM] }), f))
      .toEqual({ users: [], why: 'self_only_skip' });
  });
  it("nobody + fallback → fallback users, via 'fallback'", () =>
    expect(levelApprovers([PERM], settings({ fallback: [DM] }), facts())).toEqual({ users: ['u-dm'], via: 'fallback' }));
  it("nobody + fallback empty → why 'nobody'", () =>
    expect(levelApprovers([PERM], settings({ fallback: [DEPT] }), facts({ chain: [] }))).toEqual({ users: [], why: 'nobody' }));
  it("nobody + null fallback → why 'nobody'", () =>
    expect(levelApprovers([PERM], settings(), facts())).toEqual({ users: [], why: 'nobody' }));
  it('escalate: requester manages their department, no direct manager → parent manager', () => {
    const f = facts({
      requester: { employeeId: 'e-req', userId: 'u-req', managerUserId: null },
      chain: [
        { departmentId: 'prod', managerEmployeeId: 'e-req', managerUserId: 'u-req' },
        { departmentId: 'root', managerEmployeeId: 'e-ceo', managerUserId: 'u-ceo' },
      ],
      permissionHolders: [{ userId: 'u-req', scope: 'tenant', departmentId: null }],
    });
    expect(levelApprovers([PERM], settings(), f)).toEqual({ users: ['u-ceo'], via: 'escalated' });
  });
  it('escalate: own userId as direct manager (bad data) uses the department manager rule', () => {
    const f = facts({
      requester: { employeeId: 'e-req', userId: 'u-req', managerUserId: 'u-req' },
      permissionHolders: [{ userId: 'u-req', scope: 'tenant', departmentId: null }],
    });
    expect(levelApprovers([PERM], settings(), f)).toEqual({ users: ['u-pm'], via: 'escalated' });
  });
  it('the filer is excluded like the requester', () => {
    const filed = (over: Partial<Facts['requester']>, rest: Partial<Facts> = {}) =>
      facts({ requester: { employeeId: 'e-req', userId: null, managerUserId: 'u-dm', filerUserId: 'u-hr', ...over }, ...rest });
    const hr = { permissionHolders: [{ userId: 'u-hr', scope: 'tenant' as const, departmentId: null }] };
    // From the sources, next to another approver.
    expect(levelApprovers([PERM, DM], settings(), filed({}, hr))).toEqual({ users: ['u-dm'], via: 'sources' });
    // Named alone: the self-only setting applies, as for the requester.
    expect(levelApprovers([PERM], settings(), filed({}, hr))).toEqual({ users: ['u-dm'], via: 'escalated' });
    expect(levelApprovers([PERM], settings({ selfOnly: 'block' }), filed({}, hr))).toEqual({ users: [], why: 'self_only_block' });
    // Requester and filer both named, nobody else: still self-only.
    expect(levelApprovers([PERM], settings({ selfOnly: 'skip' }), filed({ userId: 'u-req' }, {
      permissionHolders: [{ userId: 'u-hr', scope: 'tenant', departmentId: null }, { userId: 'u-req', scope: 'tenant', departmentId: null }],
    }))).toEqual({ users: [], why: 'self_only_skip' });
    // Escalation never lands on the filer: their being the direct manager falls to the department manager.
    expect(levelApprovers([PERM], settings(), filed({ managerUserId: 'u-hr' }, hr))).toEqual({ users: ['u-pm'], via: 'escalated' });
    // The department-manager source climbs past the filer, as past the requester.
    expect([...named([DEPT], filed({}, { chain: [
      { departmentId: 'prod', managerEmployeeId: 'e-hr', managerUserId: 'u-hr' },
      { departmentId: 'root', managerEmployeeId: 'e-ceo', managerUserId: 'u-ceo' },
    ] }))]).toEqual(['u-ceo']);
    // Fallback.
    expect(levelApprovers([DEPT], settings({ fallback: [PERM] }), filed({}, { ...hr, chain: [] }))).toEqual({ users: [], why: 'nobody' });
  });
  it('a fallback that names only the requester → why nobody', () => {
    const f = facts({ permissionHolders: [{ userId: 'u-req', scope: 'tenant', departmentId: null }] });
    expect(levelApprovers([{ kind: 'employees', employeeIds: ['gone'] }], settings({ fallback: [PERM] }), f))
      .toEqual({ users: [], why: 'nobody' });
  });
});
