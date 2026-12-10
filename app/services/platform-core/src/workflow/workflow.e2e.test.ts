import { randomUUID } from 'node:crypto';
import type { Scope } from '@erp/contracts';
import { describe, expect, it } from 'vitest';
import { asTenant, connect, urls } from '@erp/testing';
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
    expect(back.workflow.history[1]).toMatchObject({ level: 'l1', levelName: 'Approval', state: 'correct', stateName: 'To correct', comment: 'one day less' });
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

// ---- Tenant-admin: editor, assignments, stuck-request recovery ----

const adminOf = (t: string) => envelope({
  subject: { userId: randomUUID(), username: 'a' },
  tenant: { tenantId: t, isolationMode: 'shared', status: 'active', features: ['hr.employee', 'hr.leave'], permissions: [], scopes: {}, admin: true },
});
type To = { kind: 'level'; level: string } | { kind: 'requester' } | { kind: 'approved' } | { kind: 'refused' };
const state = (key: string, to: To, comment: 'optional' | 'required' = 'optional') => ({ key, name: key, fires: 'any', comment, to });
const SETTINGS = { selfOnly: 'escalate', fallback: null, resubmit: 'first', withdraw: 'until_final' };
const level = (key: string, name: string, sources: unknown[], states: unknown[]) => ({ key, name, sources, states });
/** One level: Manager (direct manager); approve goes to `next`, refuse is final, correct returns. */
const managerOnly = (next: To = { kind: 'approved' }) => level('manager', 'Manager', [{ kind: 'direct_manager' }], [
  state('approved', next), state('refused', { kind: 'refused' }, 'required'), state('correct', { kind: 'requester' }, 'required'),
]);
/** Creates and publishes a workflow for hr.leave; returns its id. */
async function published(admin: ReturnType<typeof user>, name: string, graph: unknown) {
  const made = await call('POST', '/workflow/admin/definitions', admin, { documentType: 'hr.leave', name, graph });
  expect(made.status).toBe(201);
  expect((await call('POST', `/workflow/admin/definitions/${made.body.id}/publish`, admin)).status).toBe(200);
  return made.body.id as string;
}
const assign = (admin: ReturnType<typeof user>, departmentId: string | null, definitionId: string | null) =>
  call('PUT', '/workflow/admin/assignments', admin, { documentType: 'hr.leave', departmentId, definitionId });
const leaveOn = (o: Awaited<ReturnType<typeof org>>, id: string) => call('PATCH', `/hr/employees/${id}`, o.admin, { status: 'left', leftOn: '2026-11-30' });

describe('workflow administration over HTTP', () => {
  it('non-admins get 403 on every admin route', async () => {
    const o = await org();
    const id = randomUUID();
    const graph = { levels: [managerOnly()], settings: SETTINGS };
    const routes: [string, string, unknown?][] = [
      ['GET', '/workflow/admin/types'], ['GET', '/workflow/admin/directory'], ['GET', '/workflow/admin/definitions?type=hr.leave'],
      ['POST', '/workflow/admin/definitions', { documentType: 'hr.leave', name: 'X', graph }],
      ['PUT', `/workflow/admin/definitions/${id}/draft`, { graph }], ['POST', `/workflow/admin/definitions/${id}/publish`],
      ['GET', '/workflow/admin/assignments?type=hr.leave'], ['PUT', '/workflow/admin/assignments', { documentType: 'hr.leave', departmentId: null, definitionId: id }],
      ['GET', '/workflow/admin/requests?stuck=true'],
      ['POST', `/workflow/admin/requests/${id}/return`, { comment: 'x' }], ['POST', `/workflow/admin/requests/${id}/move`, { level: 'manager', comment: 'x' }],
      ['POST', `/workflow/admin/requests/${id}/cancel`, { comment: 'x' }],
    ];
    for (const [method, path, body] of routes) {
      expect(await call(method, path, o.admin, body), `${method} ${path}`)
        .toMatchObject({ status: 403, body: { error: { code: 'PERMISSION_DENIED', message: 'requires tenant-admin' } } });
    }
  }, 30_000);

  it('non-admins get 403 before their input is even read', async () => {
    const o = await org();
    const junk = { junk: true };
    const routes: [string, string, unknown?][] = [
      ['GET', '/workflow/admin/definitions?type=x%20y'], ['POST', '/workflow/admin/definitions', junk],
      ['PUT', '/workflow/admin/definitions/not-a-uuid/draft', junk], ['POST', '/workflow/admin/definitions/not-a-uuid/publish'],
      ['GET', '/workflow/admin/assignments'], ['PUT', '/workflow/admin/assignments', junk], ['GET', '/workflow/admin/requests'],
      ['POST', '/workflow/admin/requests/not-a-uuid/return', junk], ['POST', '/workflow/admin/requests/not-a-uuid/move', junk],
      ['POST', '/workflow/admin/requests/not-a-uuid/cancel', junk],
    ];
    for (const [method, path, body] of routes) {
      expect((await call(method, path, o.admin, body)).status, `${method} ${path}`).toBe(403);
      expect((await call(method, path, adminOf(o.t), body)).status, `${method} ${path} as admin`).toBe(400); // the same input is malformed
    }
  }, 30_000);

  it("a fresh tenant's editor shows the default workflow", async () => {
    const o = await org();
    const defs = (await call('GET', '/workflow/admin/definitions?type=hr.leave', adminOf(o.t))).body;
    expect(defs).toMatchObject([{ documentType: 'hr.leave', name: 'Default', draft: null, latest: { number: 1, graph: { levels: [{ key: 'l1', name: 'Approval' }] } } }]);
    expect(defs).toHaveLength(1);
    // Listing twice creates nothing more; a request filed later uses that same default.
    expect((await call('GET', '/workflow/admin/definitions', adminOf(o.t))).body).toHaveLength(1);
    expect((await call('GET', '/workflow/admin/assignments?type=hr.leave', adminOf(o.t))).body).toEqual([{ departmentId: null, definitionId: defs[0].id }]);
  }, 30_000);

  it('lists the entitled types and the directory', async () => {
    const o = await org();
    const admin = adminOf(o.t);
    expect((await call('GET', '/workflow/admin/types', admin)).body).toEqual([{ code: 'hr.leave', name: 'Leave request', approvePermission: 'hr.leave.approve' }]);
    const noLeave = envelope({ ...admin, tenant: { ...admin.tenant!, features: ['hr.employee'] } });
    expect((await call('GET', '/workflow/admin/types', noLeave)).body).toEqual([]);
    expect((await call('GET', '/workflow/admin/definitions?type=hr.leave', noLeave)).status).toBe(400);
    // Without the feature, its workflows are out of reach.
    const wf = await published(admin, 'Leave wf', { levels: [managerOnly()], settings: SETTINGS });
    expect((await call('POST', `/workflow/admin/definitions/${wf}/publish`, noLeave)).status).toBe(404);
    expect((await call('GET', '/workflow/admin/definitions', noLeave)).body).toEqual([]);
    const boss = await o.hire('Boss');
    const dir = (await call('GET', '/workflow/admin/directory', admin)).body;
    expect(dir.employees).toEqual([{ id: boss.id, name: expect.stringContaining('Boss') }]);
    expect(dir.departments).toEqual([{ id: o.company.id, name: 'Company', parentId: null }]);
    expect(dir.roles.find((r: { name: string }) => r.name === 'HR Manager').permissions).toContain('hr.leave.approve');
  }, 30_000);

  it('publish refuses an invalid graph with its messages', async () => {
    const o = await org();
    const admin = adminOf(o.t);
    const lonely = level('lonely', 'Lonely', [{ kind: 'direct_manager' }], [state('approved', { kind: 'approved' })]);
    const made = await call('POST', '/workflow/admin/definitions', admin, { documentType: 'hr.leave', name: 'Broken', graph: { levels: [managerOnly(), lonely], settings: SETTINGS } });
    expect(made.status).toBe(201);
    const pub = await call('POST', `/workflow/admin/definitions/${made.body.id}/publish`, admin);
    expect(pub).toMatchObject({ status: 400, body: { error: { code: 'INVALID_REQUEST' } } });
    expect(pub.body.error.message).toContain('level "Lonely" cannot be reached');
    // Structural checks happen on save; duplicates and unknown types are refused.
    expect((await call('POST', '/workflow/admin/definitions', admin, { documentType: 'hr.leave', name: 'Bad key', graph: { levels: [{ ...lonely, key: 'Bad Key' }], settings: SETTINGS } })).status).toBe(400);
    expect((await call('POST', '/workflow/admin/definitions', admin, { documentType: 'hr.nope', name: 'X', graph: { levels: [lonely], settings: SETTINGS } })).status).toBe(400);
    expect((await call('POST', '/workflow/admin/definitions', admin, { documentType: 'hr.leave', name: 'Broken', graph: { levels: [lonely], settings: SETTINGS } })).status).toBe(409);
    // The fixed draft publishes as version 1; then there is nothing left to publish.
    expect((await call('PUT', `/workflow/admin/definitions/${made.body.id}/draft`, admin, { graph: { levels: [managerOnly()], settings: SETTINGS } })).status).toBe(200);
    expect(await call('POST', `/workflow/admin/definitions/${made.body.id}/publish`, admin)).toMatchObject({ status: 200, body: { number: 1 } });
    expect((await call('POST', `/workflow/admin/definitions/${made.body.id}/publish`, admin)).status).toBe(409);
    const defs = (await call('GET', '/workflow/admin/definitions?type=hr.leave', admin)).body;
    expect(defs.map((d: { name: string }) => d.name)).toEqual(['Broken', 'Default']);
    expect(defs[0]).toMatchObject({ id: made.body.id, draft: null, latest: { number: 1, graph: { levels: [{ key: 'manager' }] } } });
    // Assigning needs a published version.
    const draftOnly = (await call('POST', '/workflow/admin/definitions', admin, { documentType: 'hr.leave', name: 'Draft', graph: { levels: [lonely], settings: SETTINGS } })).body.id;
    expect(await assign(admin, null, draftOnly)).toMatchObject({ status: 409, body: { error: { message: 'publish the workflow before assigning it' } } });
  }, 30_000);

  it("another tenant's admin reaches none of it", async () => {
    const o = await org();
    const admin = adminOf(o.t);
    const mine = await published(admin, 'Mine', { levels: [managerOnly()], settings: SETTINGS });
    expect((await assign(admin, null, mine)).status).toBe(200);
    const boss = await o.hire('Boss');
    const ada = await o.hire('Ada', { managerId: boss.id });
    const made = await o.file(ada.asRequester);
    await leaveOn(o, boss.id);
    expect((await call('GET', '/workflow/admin/requests?stuck=true', admin)).body).toMatchObject([{ requestId: made.body.workflow.requestId }]);

    const other = adminOf(await newTenant());
    expect((await call('GET', '/workflow/admin/definitions?type=hr.leave', other)).body.map((d: { name: string }) => d.name)).toEqual(['Default']); // its own only
    const theirs = (await call('GET', '/workflow/admin/assignments?type=hr.leave', other)).body;
    expect(theirs).toHaveLength(1); // its own default only
    expect(theirs[0].definitionId).not.toBe(mine);
    expect((await call('PUT', `/workflow/admin/definitions/${mine}/draft`, other, { graph: { levels: [managerOnly()], settings: SETTINGS } })).status).toBe(404);
    expect((await call('POST', `/workflow/admin/definitions/${mine}/publish`, other)).status).toBe(404);
    expect((await assign(other, null, mine)).status).toBe(404);
    expect((await call('GET', '/workflow/admin/requests?stuck=true', other)).body).toEqual([]);
    expect((await call('POST', `/workflow/admin/requests/${made.body.workflow.requestId}/cancel`, other, { comment: 'mine now' })).status).toBe(404);
    expect((await call('GET', '/workflow/admin/directory', other)).body).toMatchObject({ employees: [], departments: [] });
    // Untouched in its own tenant.
    expect((await call('GET', '/hr/leave/requests', ada.asRequester)).body[0]).toMatchObject({ status: 'pending', workflow: { status: 'in_progress', stuck: true } });
  }, 30_000);

  it('two levels with a correction loop', async () => {
    const o = await org();
    const admin = adminOf(o.t);
    const hrRole = (await call('GET', '/workflow/admin/directory', admin)).body.roles.find((r: { name: string }) => r.name === 'HR Manager').id;
    const eng = (await call('POST', '/hr/departments', o.admin, { name: 'Engineering', parentId: o.company.id })).body;
    const boss = await o.hire('Boss');
    const hr = await o.hire('Hr');
    await grantApprove(o.t, hr.login);
    const ada = await o.hire('Ada', { departmentId: eng.id, managerId: boss.id });
    const id = await published(admin, 'Manager then HR', { settings: SETTINGS, levels: [
      managerOnly({ kind: 'level', level: 'hr' }),
      level('hr', 'HR', [{ kind: 'roles', roleIds: [hrRole] }], [
        state('approved', { kind: 'approved' }), state('refused', { kind: 'refused' }, 'required'), state('correct', { kind: 'requester' }, 'required'),
      ]),
    ] });
    expect((await assign(admin, eng.id, id)).status).toBe(200);
    expect((await call('GET', '/workflow/admin/assignments?type=hr.leave', admin)).body).toEqual([{ departmentId: eng.id, definitionId: id }]);

    const made = await o.file(ada.asRequester);
    expect(made.body.workflow).toMatchObject({ status: 'in_progress', level: { key: 'manager', name: 'Manager' } });
    const rid = made.body.workflow.requestId;
    expect((await decide(boss.as, rid, 'approved')).body).toMatchObject({ status: 'in_progress', level: { key: 'hr' }, revision: 1 });
    expect((await call('GET', '/workflow/inbox', hr.as)).body).toMatchObject([{ requestId: rid, level: 'HR' }]);
    expect((await decide(hr.as, rid, 'correct', 'change the period', 1)).body).toMatchObject({ status: 'returned', level: null });
    const edit = { leaveTypeId: o.type.id, startDate: '2027-03-02', endDate: '2027-03-03', reason: null };
    expect((await call('POST', `/hr/leave/requests/${made.body.id}/resubmit`, ada.asRequester, edit)).body.workflow).toMatchObject({ level: { key: 'manager' }, revision: 3 });
    expect((await decide(boss.as, rid, 'approved', null, 3)).body).toMatchObject({ level: { key: 'hr' } });
    expect((await decide(hr.as, rid, 'approved', null, 4)).body).toMatchObject({ status: 'approved' });
    const done = (await call('GET', '/hr/leave/requests', ada.asRequester)).body[0];
    expect(done.status).toBe('approved');
    // The brief lists a third choose before the resubmit; the flow it describes records two (Boss, then HR's correct).
    expect(done.workflow.history.map((h: { action: string }) => h.action)).toEqual(['submit', 'choose', 'choose', 'resubmit', 'choose', 'choose']);
    expect(done.workflow.history[2]).toMatchObject({ level: 'hr', state: 'correct', actor: hr.login, comment: 'change the period' });
  }, 30_000);

  it("a sub-department inherits its parent's assignment; its own overrides it", async () => {
    const o = await org();
    const admin = adminOf(o.t);
    const eng = (await call('POST', '/hr/departments', o.admin, { name: 'Engineering', parentId: o.company.id })).body;
    const backend = (await call('POST', '/hr/departments', o.admin, { name: 'Backend', parentId: eng.id })).body;
    const engWf = await published(admin, 'Eng', { levels: [{ ...managerOnly(), name: 'Eng approval' }], settings: SETTINGS });
    const backWf = await published(admin, 'Backend', { levels: [{ ...managerOnly(), name: 'Backend approval' }], settings: SETTINGS });
    await assign(admin, eng.id, engWf);
    const boss = await o.hire('Boss');
    const bo = await o.hire('Bo', { departmentId: backend.id, managerId: boss.id });
    const al = await o.hire('Al', { managerId: boss.id });
    expect((await o.file(bo.asRequester, '2027-03-01', '2027-03-01')).body.workflow.level.name).toBe('Eng approval');
    expect((await o.file(al.asRequester, '2027-03-01', '2027-03-01')).body.workflow.level.name).toBe('Approval'); // tenant default
    await assign(admin, backend.id, backWf);
    expect((await o.file(bo.asRequester, '2027-03-08', '2027-03-08')).body.workflow.level.name).toBe('Backend approval');
    // Removing the override falls back to the parent again.
    await assign(admin, backend.id, null);
    expect((await o.file(bo.asRequester, '2027-03-15', '2027-03-15')).body.workflow.level.name).toBe('Eng approval');
  }, 30_000);

  it('version pinning', async () => {
    const o = await org();
    const admin = adminOf(o.t);
    const boss = await o.hire('Boss');
    const kim = await o.hire('Kim');
    const ada = await o.hire('Ada', { managerId: boss.id });
    const id = await published(admin, 'Pinned', { levels: [managerOnly()], settings: SETTINGS });
    await assign(admin, null, id);
    const first = await o.file(ada.asRequester, '2027-03-01', '2027-03-01');
    expect((await call('PUT', `/workflow/admin/definitions/${id}/draft`, admin, { graph: { settings: SETTINGS, levels: [
      managerOnly({ kind: 'level', level: 'kim' }),
      level('kim', 'Kim', [{ kind: 'employees', employeeIds: [kim.id] }], [state('approved', { kind: 'approved' })]),
    ] } })).status).toBe(200);
    expect(await call('POST', `/workflow/admin/definitions/${id}/publish`, admin)).toMatchObject({ status: 200, body: { number: 2 } });
    // In flight on v1: one decision ends it.
    expect((await decide(boss.as, first.body.workflow.requestId, 'approved')).body).toMatchObject({ status: 'approved' });
    // A new request takes v2: two levels.
    const second = await o.file(ada.asRequester, '2027-03-08', '2027-03-08');
    expect((await decide(boss.as, second.body.workflow.requestId, 'approved')).body).toMatchObject({ status: 'in_progress', level: { key: 'kim' } });
    expect((await decide(kim.as, second.body.workflow.requestId, 'approved', null, 1)).body).toMatchObject({ status: 'approved' });
  }, 30_000);

  it('stuck request is listed and recovered', async () => {
    const o = await org();
    const admin = adminOf(o.t);
    const boss = await o.hire('Boss');
    const kim = await o.hire('Kim');
    const ada = await o.hire('Ada', { managerId: boss.id });
    const dan = await o.hire('Dan', { managerId: kim.id });
    // Only the direct manager approves, at both levels: nobody else can keep it moving.
    const id = await published(admin, 'Manager only', { settings: SETTINGS, levels: [
      managerOnly({ kind: 'level', level: 'again' }), { ...managerOnly(), key: 'again', name: 'Again' },
    ] });
    await assign(admin, null, id);
    const made = await o.file(ada.asRequester);
    const healthy = await o.file(dan.asRequester);
    const rid = made.body.workflow.requestId;
    expect((await call('GET', '/workflow/admin/requests?stuck=true', admin)).body).toEqual([]);
    expect((await leaveOn(o, boss.id)).status).toBe(200);

    const stuck = await call('GET', '/workflow/admin/requests?stuck=true', admin);
    expect(stuck).toMatchObject({ status: 200, body: [{
      requestId: rid, documentType: 'hr.leave', documentId: made.body.id, stuck: true, revision: 0,
      title: 'Ada L · Annual · 2027-03-01–2027-03-03', route: '/hr/leave', level: { key: 'manager', name: 'Manager' },
      levels: [{ key: 'manager', name: 'Manager' }, { key: 'again', name: 'Again' }],
    }] });
    expect(stuck.body).toHaveLength(1);
    expect((await call('GET', '/workflow/admin/requests', admin)).status).toBe(400);
    expect((await call('GET', '/hr/leave/requests', ada.asRequester)).body[0].workflow).toMatchObject({ stuck: true });

    expect(await call('POST', `/workflow/admin/requests/${rid}/move`, admin, { level: 'again', comment: 'try again' }))
      .toMatchObject({ status: 409, body: { error: { message: 'level "Again" has no approver for this request' } } });
    expect((await call('POST', `/workflow/admin/requests/${rid}/move`, admin, { level: 'nowhere', comment: 'x' })).status).toBe(400);
    expect((await call('POST', `/workflow/admin/requests/${rid}/return`, admin, { comment: '  ' })).status).toBe(400);
    const back = await call('POST', `/workflow/admin/requests/${rid}/return`, admin, { comment: 'your manager left; pick a new one' });
    expect(back).toMatchObject({ status: 200, body: { status: 'returned', level: null, stuck: false } });
    expect(back.body.history.map((h: { action: string }) => h.action)).toEqual(['submit', 'admin_return']); // one row; the refused move left none
    expect(back.body.history.at(-1)).toMatchObject({ action: 'admin_return', level: 'manager', state: null, actor: admin.subject.userId, comment: 'your manager left; pick a new one' });
    expect((await call('GET', '/hr/leave/requests', ada.asRequester)).body[0]).toMatchObject({ status: 'pending', workflow: { status: 'returned', canEdit: true } });
    expect((await call('GET', '/workflow/admin/requests?stuck=true', admin)).body).toEqual([]);

    // Not stuck: no recovery.
    expect(await call('POST', `/workflow/admin/requests/${healthy.body.workflow.requestId}/cancel`, admin, { comment: 'no' }))
      .toMatchObject({ status: 409, body: { error: { message: 'only a stuck request can be recovered' } } });
    // Kim leaves too; cancel withdraws it and leave follows.
    await leaveOn(o, kim.id);
    const gone = await call('POST', `/workflow/admin/requests/${healthy.body.workflow.requestId}/cancel`, admin, { comment: 'nobody left to approve' });
    expect(gone).toMatchObject({ status: 200, body: { status: 'withdrawn' } });
    expect(gone.body.history.at(-1)).toMatchObject({ action: 'admin_cancel', comment: 'nobody left to approve' });
    expect((await call('GET', '/hr/leave/requests', dan.asRequester)).body[0].status).toBe('cancelled');
  }, 30_000);

  it('admin move lands on a level that has an approver', async () => {
    const o = await org();
    const admin = adminOf(o.t);
    const boss = await o.hire('Boss');
    const kim = await o.hire('Kim');
    const ada = await o.hire('Ada', { managerId: boss.id });
    const id = await published(admin, 'Manager then Kim', { settings: SETTINGS, levels: [
      managerOnly({ kind: 'level', level: 'kim' }),
      level('kim', 'Kim', [{ kind: 'employees', employeeIds: [kim.id] }], [state('approved', { kind: 'approved' })]),
    ] });
    await assign(admin, null, id);
    const made = await o.file(ada.asRequester);
    await leaveOn(o, boss.id);
    const moved = await call('POST', `/workflow/admin/requests/${made.body.workflow.requestId}/move`, admin, { level: 'kim', comment: 'skip the manager' });
    expect(moved).toMatchObject({ status: 200, body: { status: 'in_progress', level: { key: 'kim' }, stuck: false, revision: 1 } });
    expect(moved.body.history.map((h: { action: string }) => h.action)).toEqual(['submit', 'admin_move']);
    expect(moved.body.history.at(-1)).toMatchObject({ action: 'admin_move', level: 'manager', comment: 'skip the manager' });
    expect((await decide(kim.as, made.body.workflow.requestId, 'approved', null, 1)).body).toMatchObject({ status: 'approved' });
  }, 30_000);

  it('fallback applies live', async () => {
    const o = await org();
    const admin = adminOf(o.t);
    const boss = await o.hire('Boss');
    const lead = await o.hire('Lead');
    const ada = await o.hire('Ada', { managerId: boss.id });
    const id = await published(admin, 'With fallback', { levels: [managerOnly()], settings: { ...SETTINGS, fallback: [{ kind: 'employees', employeeIds: [lead.id] }] } });
    await assign(admin, null, id);
    const made = await o.file(ada.asRequester);
    expect((await call('GET', '/workflow/inbox', lead.as)).body).toEqual([]);
    await leaveOn(o, boss.id);
    expect((await call('GET', '/workflow/inbox', lead.as)).body).toMatchObject([{ requestId: made.body.workflow.requestId }]);
    expect((await call('GET', '/workflow/admin/requests?stuck=true', admin)).body).toEqual([]);
    expect((await call('GET', '/hr/leave/requests', ada.asRequester)).body[0].workflow).toMatchObject({ stuck: false });
  }, 30_000);

  it('skip: a request whose every level is skipped is refused, not approved by nobody', async () => {
    const o = await org();
    const admin = adminOf(o.t);
    const ada = await o.hire('Ada');
    const id = await published(admin, 'Only Ada', { settings: { ...SETTINGS, selfOnly: 'skip' }, levels: [
      level('solo', 'Solo', [{ kind: 'employees', employeeIds: [ada.id] }], [state('approved', { kind: 'approved' })]),
    ] });
    await assign(admin, null, id);
    expect(await o.file(ada.asRequester)).toMatchObject({
      status: 409, body: { error: { code: 'CONFLICT', message: 'every level was skipped; nobody can approve this request' } },
    });
    expect((await call('GET', '/hr/leave/requests', ada.asRequester)).body).toEqual([]);
  }, 30_000);

  it('skip: the requester-only level is passed and the request waits at the next one', async () => {
    const o = await org();
    const admin = adminOf(o.t);
    const ada = await o.hire('Ada');
    const kim = await o.hire('Kim');
    const id = await published(admin, 'Ada then Kim', { settings: { ...SETTINGS, selfOnly: 'skip' }, levels: [
      level('solo', 'Solo', [{ kind: 'employees', employeeIds: [ada.id] }], [state('approved', { kind: 'level', level: 'kim' })]),
      level('kim', 'Kim', [{ kind: 'employees', employeeIds: [kim.id] }], [state('approved', { kind: 'approved' })]),
    ] });
    await assign(admin, null, id);
    const made = await o.file(ada.asRequester);
    expect(made).toMatchObject({ status: 201, body: { workflow: { status: 'in_progress', level: { key: 'kim' } } } });
    expect((await decide(kim.as, made.body.workflow.requestId, 'approved')).body).toMatchObject({ status: 'approved' });
  }, 30_000);

  it("resubmit 'sender': a request corrected at level 2 comes back to level 2", async () => {
    const o = await org();
    const admin = adminOf(o.t);
    const boss = await o.hire('Boss');
    const kim = await o.hire('Kim');
    const ada = await o.hire('Ada', { managerId: boss.id });
    const id = await published(admin, 'Back to sender', { settings: { ...SETTINGS, resubmit: 'sender' }, levels: [
      managerOnly({ kind: 'level', level: 'kim' }),
      level('kim', 'Kim', [{ kind: 'employees', employeeIds: [kim.id] }], [state('approved', { kind: 'approved' }), state('correct', { kind: 'requester' })]),
    ] });
    await assign(admin, null, id);
    const made = await o.file(ada.asRequester);
    const rid = made.body.workflow.requestId;
    await decide(boss.as, rid, 'approved');
    expect((await decide(kim.as, rid, 'correct', null, 1)).body).toMatchObject({ status: 'returned' });
    const edit = { leaveTypeId: o.type.id, startDate: '2027-03-02', endDate: '2027-03-03', reason: null };
    expect((await call('POST', `/hr/leave/requests/${made.body.id}/resubmit`, ada.asRequester, edit)).body.workflow)
      .toMatchObject({ status: 'in_progress', level: { key: 'kim' }, revision: 3 });
  }, 30_000);

  it('a returned request nobody can correct is stuck; the admin cancels or moves it', async () => {
    const o = await org();
    const admin = adminOf(o.t);
    const hrLogin = await login(o.t);
    const asHr = user(o.t, { userId: hrLogin });
    const boss = await o.hire('Boss');
    // Ada has no login: HR files for her.
    const ada = (await call('POST', '/hr/employees', o.admin, {
      firstName: 'Ada', lastName: 'L', email: 'p@t.test', departmentId: o.company.id, hireDate: '2026-01-05', managerId: boss.id,
    })).body;
    const fileForAda = (startDate: string, endDate: string) =>
      call('POST', '/hr/leave/requests', asHr, { employeeId: ada.id, leaveTypeId: o.type.id, startDate, endDate });
    const one = (await fileForAda('2027-03-01', '2027-03-03')).body;
    const two = (await fileForAda('2027-04-05', '2027-04-05')).body;
    for (const r of [one, two]) await decide(boss.as, r.workflow.requestId, 'correct', 'fix it');
    expect((await call('GET', '/workflow/admin/requests?stuck=true', admin)).body).toEqual([]); // HR can still correct them

    const db = await connect(urls.app);
    await asTenant(db, o.t, () => db.query("UPDATE platform.tenant_user SET status = 'disabled' WHERE id = $1", [hrLogin]));
    await db.end();

    const stuck = (await call('GET', '/workflow/admin/requests?stuck=true', admin)).body;
    expect(stuck).toHaveLength(2);
    expect(stuck.find((s: { requestId: string }) => s.requestId === one.workflow.requestId)).toMatchObject({ stuck: true, level: null, revision: 1, levels: [{ key: 'l1' }] });
    expect(await call('POST', `/workflow/admin/requests/${one.workflow.requestId}/return`, admin, { comment: 'x' }))
      .toMatchObject({ status: 409, body: { error: { message: 'the request is already with the requester' } } });

    const gone = await call('POST', `/workflow/admin/requests/${one.workflow.requestId}/cancel`, admin, { comment: 'nobody can correct it' });
    expect(gone).toMatchObject({ status: 200, body: { status: 'withdrawn', stuck: false } });
    expect(gone.body.history.at(-1)).toMatchObject({ action: 'admin_cancel', level: null });
    const moved = await call('POST', `/workflow/admin/requests/${two.workflow.requestId}/move`, admin, { level: 'l1', comment: 'decide it as is' });
    expect(moved).toMatchObject({ status: 200, body: { status: 'in_progress', level: { key: 'l1' }, stuck: false } });

    const leave = (await call('GET', '/hr/leave/requests', o.admin)).body;
    expect(leave.find((r: { id: string }) => r.id === one.id).status).toBe('cancelled');
    expect((await call('GET', `/hr/leave/balances?year=2027&employeeId=${ada.id}`, o.admin)).body).toMatchObject([{ taken: 0, pending: 1 }]);
    expect((await call('GET', '/workflow/admin/requests?stuck=true', admin)).body).toEqual([]);
  }, 30_000);
});
