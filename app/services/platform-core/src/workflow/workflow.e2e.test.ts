import { randomUUID } from 'node:crypto';
import type { Scope } from '@erp/contracts';
import { describe, expect, it } from 'vitest';
import { call, envelope, login, platform, startApp } from '../e2e-harness';

// The approval engine over HTTP, with leave as its first document type: the tenant's default workflow
// (one level: direct manager + department manager + hr.leave.approve holders), decided through /workflow.
startApp();

const HR = ['hr.employee.read', 'hr.employee.write', 'hr.department.read', 'hr.department.write', 'hr.leave.read', 'hr.leave.write', 'hr.leave.approve'];
const newTenant = async () => (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'Workflow e2e' })).body.id as string;
const user = (tenantId: string, o: { permissions?: string[]; scope?: Scope; features?: string[]; userId?: string; employeeId?: string; departmentId?: string } = {}) => {
  const permissions = o.permissions ?? HR;
  return envelope({
    subject: { userId: o.userId ?? randomUUID(), username: 'u' },
    tenant: {
      tenantId, isolationMode: 'shared', status: 'active', features: o.features ?? ['hr.employee', 'hr.leave'], permissions,
      scopes: Object.fromEntries(permissions.map((p) => [p, o.scope ?? 'tenant'])), employeeId: o.employeeId, departmentId: o.departmentId,
    },
  });
};

/** A tenant with a Company department and an Annual leave type; `hire` adds a person with a login. */
async function org() {
  const t = await newTenant();
  const admin = user(t);
  const company = (await call('POST', '/hr/departments', admin, { name: 'Company' })).body;
  const type = (await call('POST', '/hr/leave/types', admin, { name: 'Annual', annualDays: 20 })).body;
  const hire = async (firstName: string, o: { departmentId?: string; managerId?: string } = {}) => {
    const userId = await login(t);
    const departmentId = o.departmentId ?? company.id;
    const e = (await call('POST', '/hr/employees', admin, {
      firstName, lastName: 'L', email: 'p@t.test', departmentId, hireDate: '2026-01-05', userId, managerId: o.managerId,
    })).body;
    // As the gateway mints them: no permission at all, except a requester's own hr.leave read/write.
    const as = user(t, { userId, employeeId: e.id, departmentId, permissions: [] });
    const asRequester = user(t, { userId, employeeId: e.id, departmentId, scope: 'self', permissions: ['hr.leave.read', 'hr.leave.write'] });
    return { id: e.id as string, login: userId, as, asRequester };
  };
  const file = (as: ReturnType<typeof user>, startDate = '2027-03-01', endDate = '2027-03-03') =>
    call('POST', '/hr/leave/requests', as, { leaveTypeId: type.id, startDate, endDate, reason: null });
  return { t, admin, company, type, hire, file };
}
/** Gives `userId` the system role HR Manager (hr.leave.approve among others) at tenant scope, as a real role assignment. */
async function grantApprove(t: string, userId: string) {
  const tenantAdmin = envelope({ subject: { userId: randomUUID(), username: 'a' }, tenant: { tenantId: t, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {}, admin: true } });
  const hrRole = (await call('GET', '/roles', tenantAdmin)).body.find((r: { name: string }) => r.name === 'HR Manager').id;
  expect((await call('PUT', `/users/${userId}/roles`, tenantAdmin, { roles: [{ roleId: hrRole, scope: 'tenant' }] })).status).toBe(200);
}
const decide = (as: ReturnType<typeof user>, requestId: string, state: string, comment: string | null = null, revision = 0) =>
  call('POST', `/workflow/requests/${requestId}/decide`, as, { revision, state, comment });

describe('approval workflow over HTTP', () => {
  it('default workflow: the manager approves; balance moves to taken in the same commit', async () => {
    const o = await org();
    const boss = await o.hire('Boss');
    const ada = await o.hire('Ada', { managerId: boss.id });
    const made = await o.file(ada.asRequester);
    expect(made.status).toBe(201);
    expect(made.body.workflow).toMatchObject({ status: 'in_progress', level: { key: 'l1', name: 'Approval' }, stuck: false, revision: 0, choices: [] });

    const inbox = await call('GET', '/workflow/inbox', boss.as);
    expect(inbox).toMatchObject({ status: 200, body: [{
      requestId: made.body.workflow.requestId, documentType: 'hr.leave', documentId: made.body.id,
      title: 'Ada L · Annual · 2027-03-01–2027-03-03', route: '/hr/leave', level: 'Approval',
    }] });
    expect((await call('GET', '/workflow/inbox', ada.as)).body).toEqual([]);
    const seen = (await call('GET', '/hr/leave/requests', boss.as)).body[0];
    expect(seen.workflow.choices.map((c: { key: string }) => c.key)).toEqual(['approved', 'refused', 'correct']);

    // Another tenant, even with every permission, reaches none of it.
    const other = user(await newTenant());
    expect((await decide(other, made.body.workflow.requestId, 'approved')).status).toBe(404);
    expect((await call('GET', '/workflow/inbox', other)).body).toEqual([]);

    const ok = await decide(boss.as, made.body.workflow.requestId, 'approved');
    expect(ok).toMatchObject({ status: 200, body: { status: 'approved', level: null, revision: 1, choices: [] } });
    expect((await call('GET', '/hr/leave/requests', boss.as)).body).toMatchObject([{ id: made.body.id, status: 'approved', decidedBy: boss.login }]);
    expect((await call('GET', `/hr/leave/balances?year=2027&employeeId=${ada.id}`, o.admin)).body).toMatchObject([{ taken: 3, pending: 0 }]);
    expect((await call('GET', '/workflow/inbox', boss.as)).body).toEqual([]);
    // Deciding again on the old revision is a conflict, not a second decision.
    expect((await decide(boss.as, made.body.workflow.requestId, 'refused', 'no')).status).toBe(409);
  }, 30_000);

  it('the requester cannot decide their own request', async () => {
    const o = await org();
    const boss = await o.hire('Boss');
    const ada = await o.hire('Ada', { managerId: boss.id });
    await grantApprove(o.t, ada.login); // Ada holds hr.leave.approve over everyone, herself included
    const asAda = user(o.t, { userId: ada.login, employeeId: ada.id, departmentId: o.company.id }); // tenant scope on every HR permission
    const made = await o.file(asAda);
    expect(made.body.workflow).toMatchObject({ status: 'in_progress', choices: [] });
    expect(await decide(asAda, made.body.workflow.requestId, 'approved')).toMatchObject({ status: 403, body: { error: { code: 'PERMISSION_DENIED' } } });
    expect((await call('GET', '/hr/leave/requests', asAda)).body.find((r: { id: string }) => r.id === made.body.id))
      .toMatchObject({ status: 'pending', workflow: { status: 'in_progress', revision: 0, choices: [] } });
    // Boss is still the approver.
    expect((await call('GET', '/workflow/inbox', boss.as)).body).toMatchObject([{ documentId: made.body.id }]);
    expect((await decide(boss.as, made.body.workflow.requestId, 'approved')).status).toBe(200);
  }, 30_000);

  it('refuse needs a comment', async () => {
    const o = await org();
    const boss = await o.hire('Boss');
    const ada = await o.hire('Ada', { managerId: boss.id });
    const made = await o.file(ada.asRequester);
    expect(await decide(boss.as, made.body.workflow.requestId, 'refused')).toMatchObject({
      status: 403, body: { error: { code: 'PERMISSION_DENIED', message: 'a comment is required for "Refused"' } },
    });
    expect(await decide(boss.as, made.body.workflow.requestId, 'refused', 'busy month')).toMatchObject({ status: 200, body: { status: 'refused' } });
    expect((await call('GET', '/hr/leave/requests', ada.asRequester)).body[0]).toMatchObject({ status: 'rejected', decisionNote: 'busy month' });
  }, 30_000);

  it('correct sends it back; the requester edits and resubmits; it restarts at level 1', async () => {
    const o = await org();
    const boss = await o.hire('Boss');
    const ada = await o.hire('Ada', { managerId: boss.id });
    const made = await o.file(ada.asRequester);
    expect((await decide(boss.as, made.body.workflow.requestId, 'correct', 'one day less')).body).toMatchObject({ status: 'returned', level: null });
    const back = (await call('GET', '/hr/leave/requests', ada.asRequester)).body[0];
    expect(back).toMatchObject({ status: 'pending', workflow: { status: 'returned', canEdit: true, canWithdraw: true } });
    // Nobody else edits it; the approver cannot decide it while it is with the requester.
    const edit = { leaveTypeId: o.type.id, startDate: '2027-03-01', endDate: '2027-03-02', reason: 'shorter' };
    expect((await call('POST', `/hr/leave/requests/${made.body.id}/resubmit`, o.admin, edit)).status).toBe(403);
    expect((await decide(boss.as, made.body.workflow.requestId, 'approved', null, 1)).status).toBe(409);

    const again = await call('POST', `/hr/leave/requests/${made.body.id}/resubmit`, ada.asRequester, edit);
    expect(again).toMatchObject({ status: 200, body: { endDate: '2027-03-02', days: 2, reason: 'shorter', workflow: { status: 'in_progress', level: { key: 'l1' }, canEdit: false } } });
    expect(again.body.workflow.history.map((h: { action: string }) => h.action)).toEqual(['submit', 'choose', 'resubmit']);
    expect(again.body.workflow.history[1]).toMatchObject({ level: 'l1', state: 'correct', actor: boss.login, comment: 'one day less' });
    expect((await call('GET', `/hr/leave/balances?year=2027&employeeId=${ada.id}`, o.admin)).body).toMatchObject([{ taken: 0, pending: 2 }]);
    expect((await call('POST', `/hr/leave/requests/${made.body.id}/resubmit`, ada.asRequester, edit)).status).toBe(403); // no longer with her
  }, 30_000);

  it('resubmit racing withdraw: no deadlock, and leave agrees with the workflow', async () => {
    const o = await org();
    const boss = await o.hire('Boss');
    const ada = await o.hire('Ada', { managerId: boss.id });
    const edit = { leaveTypeId: o.type.id, startDate: '2027-03-01', endDate: '2027-03-02', reason: null };
    for (let i = 0; i < 4; i++) {
      const start = `2027-04-${String(5 + 7 * i).padStart(2, '0')}`; // Mondays
      const made = await o.file(ada.asRequester, start, start);
      await decide(boss.as, made.body.workflow.requestId, 'correct', 'redo');
      const results = await Promise.all([
        call('POST', `/hr/leave/requests/${made.body.id}/resubmit`, ada.asRequester, { ...edit, startDate: start, endDate: start }),
        call('POST', `/hr/leave/requests/${made.body.id}/cancel`, ada.asRequester),
      ]);
      expect(results.map((r) => r.status)).not.toContain(500);
      const after = (await call('GET', '/hr/leave/requests', ada.asRequester)).body.find((r: { id: string }) => r.id === made.body.id);
      expect([after.status, after.workflow.status]).toEqual(['cancelled', 'withdrawn']); // withdraw wins or follows the resubmit
    }
  }, 60_000);

  it('concurrent decisions: one wins', async () => {
    const o = await org();
    const boss = await o.hire('Boss');
    const kim = await o.hire('Kim');
    await call('PATCH', `/hr/departments/${o.company.id}`, o.admin, { managerId: kim.id });
    const ada = await o.hire('Ada', { managerId: boss.id });
    const made = await o.file(ada.asRequester);
    const id = made.body.workflow.requestId;
    const results = await Promise.all([decide(boss.as, id, 'approved'), decide(kim.as, id, 'approved')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.message).toBe('the request changed meanwhile; reload it');
    const history = (await call('GET', '/hr/leave/requests', ada.asRequester)).body[0].workflow.history;
    expect(history.map((h: { action: string }) => h.action)).toEqual(['submit', 'choose']);
  }, 30_000);

  it('submission is blocked when level 1 has nobody', async () => {
    const o = await org();
    const ada = await o.hire('Ada');
    expect(await o.file(ada.asRequester)).toMatchObject({
      status: 409, body: { error: { code: 'CONFLICT', message: 'level "Approval" has no approver for this request' } },
    });
    expect((await call('GET', '/hr/leave/requests', ada.asRequester)).body).toEqual([]);
  }, 30_000);

  it('whoever files for someone does not approve it', async () => {
    const o = await org();
    // An HR user holding hr.leave.approve at tenant scope through a real role (not only in the envelope).
    const hrLogin = await login(o.t);
    await grantApprove(o.t, hrLogin);
    const asHr = user(o.t, { userId: hrLogin });

    // Ada has nobody else: the filer is her only approver, so the default (escalate, then block) blocks it.
    const ada = await o.hire('Ada');
    expect(await call('POST', '/hr/leave/requests', asHr, { employeeId: ada.id, leaveTypeId: o.type.id, startDate: '2027-03-01', endDate: '2027-03-03' })).toMatchObject({
      status: 409, body: { error: { code: 'CONFLICT', message: 'level "Approval": the requester or whoever filed the request is its only approver' } },
    });
    // Ada has a manager: he alone approves; the filer neither sees it in the inbox nor decides it.
    const boss = await o.hire('Boss');
    await call('PATCH', `/hr/employees/${ada.id}`, o.admin, { managerId: boss.id });
    const made = await call('POST', '/hr/leave/requests', asHr, { employeeId: ada.id, leaveTypeId: o.type.id, startDate: '2027-03-01', endDate: '2027-03-03' });
    expect(made.status).toBe(201);
    expect((await call('GET', '/workflow/inbox', asHr)).body).toEqual([]);
    expect((await call('GET', '/workflow/inbox', boss.as)).body).toMatchObject([{ documentId: made.body.id }]);
    expect((await decide(asHr, made.body.workflow.requestId, 'approved')).status).toBe(403);
  }, 30_000);

  it('self only escalates', async () => {
    const o = await org();
    const ceo = await o.hire('Ceo');
    await call('PATCH', `/hr/departments/${o.company.id}`, o.admin, { managerId: ceo.id });
    const ops = (await call('POST', '/hr/departments', o.admin, { name: 'Ops', parentId: o.company.id })).body;
    const lee = await o.hire('Lee', { departmentId: ops.id });
    await call('PATCH', `/hr/departments/${ops.id}`, o.admin, { managerId: lee.id });
    const made = await o.file(lee.asRequester);
    expect(made.status).toBe(201);
    expect((await call('GET', '/workflow/inbox', ceo.as)).body).toMatchObject([{ documentId: made.body.id }]);
    expect((await call('GET', '/workflow/inbox', lee.as)).body).toEqual([]);
  }, 30_000);

  it('withdraw until final', async () => {
    const o = await org();
    const boss = await o.hire('Boss');
    const ada = await o.hire('Ada', { managerId: boss.id });
    const made = await o.file(ada.asRequester);
    expect((await call('POST', `/hr/leave/requests/${made.body.id}/cancel`, o.admin)).status).toBe(403); // not the requester nor the filer
    const gone = await call('POST', `/hr/leave/requests/${made.body.id}/cancel`, ada.asRequester);
    expect(gone).toMatchObject({ status: 200, body: { status: 'cancelled', workflow: { status: 'withdrawn', canWithdraw: false } } });
    expect(gone.body.workflow.history.at(-1)).toMatchObject({ action: 'withdraw', actor: ada.login });
    expect((await call('GET', '/workflow/inbox', boss.as)).body).toEqual([]);
    expect((await decide(boss.as, made.body.workflow.requestId, 'approved', null, 1)).status).toBe(404); // no longer his to see: never decided, not current
  }, 30_000);
});
