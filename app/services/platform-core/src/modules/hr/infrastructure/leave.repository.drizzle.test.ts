import { randomUUID } from 'node:crypto';
import type { ErpContext, Scope, TxHandle, WorkflowApi, WorkflowSubject } from '@erp/contracts';
import { TenantConnectionProvider } from '@erp/nest-platform';
import { asTenant, connect, urls } from '@erp/testing';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantTxAdapter } from '../../../shared/infrastructure/tenant-tx.adapter';
import { leave } from '../application/leave';
import { DrizzleHrRepository } from './hr.repository.drizzle';
import { DrizzleLeaveRepository } from './leave.repository.drizzle';

// The leave use cases against the dev database as erp_app, with the real repositories: RLS picks the
// tenant, scopeFilter and the direct-report relationship the requests within it.

const pool = new Pool({ connectionString: urls.app, max: 4 });
const tenantTx = new TenantTxAdapter(new TenantConnectionProvider(pool));
const hr = new DrizzleHrRepository();
const repo = new DrizzleLeaveRepository();
// The engine stands in: it records the subject leave registers, and makes `visible` readable as its approvers would.
let subject: WorkflowSubject;
let visible: string[] = [];
const workflow: WorkflowApi = {
  register: (type) => { subject = type.subject; },
  submit: async () => {}, lock: async () => {}, resubmit: async () => {}, withdraw: async () => {},
  status: async () => ({}), visibleTo: async () => visible,
};
const app = leave(tenantTx, hr, repo, workflow);
const [A, B] = [randomUUID(), randomUUID()];

const SELF = { 'hr.leave.read': 'self', 'hr.leave.write': 'self' } as const;
const ALL = { 'hr.leave.read': 'tenant', 'hr.leave.write': 'tenant', 'hr.leave.approve': 'tenant' } as const;
const login: Record<string, string> = {}; // user id by first name
const e: Record<string, string> = {}; // employee id by first name
const d: Record<string, string> = {};
const t: Record<string, string> = {}; // leave type id by name

/** The caller `who`, as the gateway would mint them: their employee and department, and these scopes. */
const as = (who: string, scopes: Record<string, Scope> = SELF, tenantId: string = A): ErpContext => ({
  v: 1, requestId: randomUUID(), issuedAt: 0, expiresAt: 1, subject: { userId: login[who] ?? randomUUID(), username: who },
  tenant: {
    tenantId, isolationMode: 'shared', status: 'active', features: ['hr.leave'], permissions: Object.keys(scopes), scopes,
    employeeId: e[who], departmentId: who === 'boss' || who === 'hr' ? d.root : who === 'y' ? d.x : d.sub,
  },
});
const run = <T>(tenantId: string, fn: (tx: TxHandle) => Promise<T>) => tenantTx.run(as('hr', ALL, tenantId), fn);
const status = (p: Promise<unknown>) => p.then(() => 200, (err: { status?: number }) => err.status ?? err);

beforeAll(async () => {
  const staff: ErpContext = { v: 1, requestId: 'r', issuedAt: 0, expiresAt: 1, subject: { userId: 's', username: 's' }, platform: { roles: ['super-admin'] } };
  for (const id of [A, B]) {
    await tenantTx.runForNewTenant(staff, id, async (tx) => {
      await (tx as unknown as PoolClient).query('INSERT INTO platform.tenant (id, name) VALUES ($1, $2)', [id, 'leave-test']);
    });
  }
  const person = async (tx: TxHandle, name: string, departmentId: string, managerId: string | null = null) => {
    login[name] = randomUUID();
    e[name] = await hr.insertEmployee(tx, {
      firstName: name, lastName: 'Test', email: `${name}@t.test`, jobTitle: null, departmentId, hireDate: '2026-01-01', managerId, userId: login[name],
    });
  };
  // A: boss ← mgr ← e1, e2 (all under root ← sub); hr at the root. B: y.
  await run(A, async (tx) => {
    d.root = await hr.insertDepartment(tx, { name: 'root', parentId: null });
    d.sub = await hr.insertDepartment(tx, { name: 'sub', parentId: d.root });
    await person(tx, 'boss', d.root);
    await person(tx, 'hr', d.root);
    await person(tx, 'mgr', d.sub, e.boss);
    for (const n of ['e1', 'e2', 'e3']) await person(tx, n, d.sub, e.mgr);
    t.annual = (await repo.insertType(tx, { name: 'Annual', paid: true, annualDays: 10 })).id;
    t.sick = (await repo.insertType(tx, { name: 'Sick', paid: true, annualDays: null })).id;
  });
  await run(B, async (tx) => {
    d.x = await hr.insertDepartment(tx, { name: 'x', parentId: null });
    await person(tx, 'y', d.x);
    t.other = (await repo.insertType(tx, { name: 'Annual', paid: true, annualDays: 20 })).id;
  });
});

afterAll(async () => {
  const m = await connect(urls.migrator);
  for (const id of [A, B]) {
    await asTenant(m, id, async () => {
      for (const table of ['hr.leave_request', 'hr.leave_type', 'hr.employee', 'hr.department']) await m.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [id]);
      await m.query('DELETE FROM platform.tenant WHERE id = $1', [id]);
    });
  }
  await m.end();
  await pool.end();
});

// 2027-01-04 is a Monday; everything is in the future, so approved leave can still be cancelled.
const week = (n: number) => {
  const mon = new Date(Date.UTC(2027, 0, 4 + 7 * n));
  const fri = new Date(mon.getTime() + 4 * 864e5);
  return { startDate: mon.toISOString().slice(0, 10), endDate: fri.toISOString().slice(0, 10) };
};
const ask = (who: string, extra: object = {}, scopes: Record<string, Scope> = SELF) =>
  app.request(as(who, scopes), { leaveTypeId: t.annual, ...week(0), reason: null, ...extra });

describe('requests and balance', () => {
  it('an employee asks for themselves; the working days and the names come back', async () => {
    const r = await ask('e1');
    expect(r).toMatchObject({
      employeeId: e.e1, employeeName: 'e1 Test', leaveTypeName: 'Annual', ...week(0), days: 5, status: 'pending',
      decidedBy: null, canCancel: true, workflow: null,
    });
    expect(await app.balances(as('e1'), { year: 2027 })).toEqual([
      { leaveTypeId: t.annual, leaveTypeName: 'Annual', year: 2027, allowance: 10, taken: 0, pending: 5, remaining: 5 },
    ]);
  });

  it('overlap → 409; beyond the balance → 409; a type without balance is not counted', async () => {
    expect(await status(ask('e1', { startDate: '2027-01-06', endDate: '2027-01-12' }))).toBe(409);
    expect(await status(ask('e1', { startDate: '2027-01-11', endDate: '2027-01-18' }))).toBe(409); // 6 days, 5 remain
    expect((await ask('e1', { ...week(1) })).days).toBe(5);
    expect(await status(ask('e1', { ...week(2) }))).toBe(409);
    expect((await ask('e1', { leaveTypeId: t.sick, ...week(2) })).days).toBe(5);
    expect(await status(ask('e1', { startDate: '2027-01-02', endDate: '2027-01-03' }))).toBe(400); // a weekend
  });

  it('someone else\'s record needs write scope over them; a login without a record gets 404', async () => {
    expect(await status(ask('e2', { employeeId: e.e1 }))).toBe(404); // self scope, cannot read e1
    expect(await status(ask('e2', { employeeId: e.e1 }, { ...SELF, 'hr.leave.read': 'department' }))).toBe(403);
    expect(await status(app.request(as('nobody'), { leaveTypeId: t.annual, ...week(5), reason: null }))).toBe(404);
  });

  it('two concurrent requests that each fit the balance, but not together: exactly one passes', async () => {
    const sixDays = (n: number) => ({ startDate: week(n).startDate, endDate: week(n + 1).startDate }); // Mon to next Mon
    const results = await Promise.all([status(ask('e3', sixDays(3))), status(ask('e3', sixDays(5)))]);
    expect(results.sort()).toEqual([200, 409]);
    expect((await app.balances(as('e3'), { year: 2027 }))[0]).toMatchObject({ pending: 6, remaining: 4 });
  });

  it('an employee who left cannot ask for leave', async () => {
    await run(A, (tx) => hr.updateEmployee(tx, e.e2, { status: 'left', leftOn: '2026-11-30' }));
    try {
      expect(await status(ask('hr', { employeeId: e.e2, ...week(8) }, ALL))).toBe(409);
    } finally {
      await run(A, (tx) => hr.updateEmployee(tx, e.e2, { status: 'active', leftOn: null }));
    }
  });
});

// The engine and its rules are tested in workflow.e2e; here, the leave side of the contract with it.
describe('the workflow subject', () => {
  it('a final outcome records the decision once; approved leave can still be cancelled before it starts', async () => {
    const r = await ask('e1', { leaveTypeId: t.sick, ...week(6) });
    expect(r).toMatchObject({ status: 'pending', workflow: null, canCancel: true });
    await run(A, (tx) => subject.onFinal(tx, r.id, 'approved', { userId: login.mgr, comment: 'enjoy' }));
    const ok = (await app.requests(as('e1'))).find((x) => x.id === r.id);
    expect(ok).toMatchObject({ status: 'approved', decidedBy: login.mgr, decisionNote: 'enjoy', canCancel: true });
    expect(ok!.decidedAt).toBeInstanceOf(Date);
    expect(await status(run(A, (tx) => subject.onFinal(tx, r.id, 'refused', { userId: login.mgr, comment: null })))).toBe(409); // no longer pending
    expect((await app.cancel(as('e1'), r.id)).status).toBe('cancelled');
    expect(await status(app.cancel(as('e1'), r.id))).toBe(409);
  });

  it('withdrawn cancels; summaries name employee, type and period, and only in the tenant', async () => {
    const r = await ask('e3', { leaveTypeId: t.sick, ...week(7) });
    expect(await run(A, (tx) => subject.summaries(tx, [r.id]))).toEqual({
      [r.id]: { title: `e3 Test · Sick · ${week(7).startDate}–${week(7).endDate}`, route: '/hr/leave' },
    });
    expect(await run(B, (tx) => subject.summaries(tx, [r.id]))).toEqual({});
    expect(await status(run(B, (tx) => subject.onWithdrawn(tx, r.id)))).toBe(409); // not in B: nothing changes
    await run(A, (tx) => subject.onWithdrawn(tx, r.id));
    expect((await app.requests(as('e3'))).find((x) => x.id === r.id)!.status).toBe('cancelled');
  });

  it('the workflow\'s approvers read a request outside their scope, never across tenants', async () => {
    const r = await ask('e1', { leaveTypeId: t.sick, ...week(9) });
    expect((await app.requests(as('e2'))).map((x) => x.id)).not.toContain(r.id);
    visible = [r.id];
    try {
      expect((await app.requests(as('e2'))).map((x) => x.id)).toContain(r.id);
      expect((await app.requests(as('y', ALL, B))).map((x) => x.id)).not.toContain(r.id);
    } finally {
      visible = [];
    }
  });
});

describe('leave types', () => {
  it('only tenant scope on hr.leave.approve creates or changes them; names are unique per tenant', async () => {
    expect(await status(app.createType(as('e1'), { name: 'X', paid: true, annualDays: null }))).toBe(403);
    expect(await status(app.createType(as('hr', { 'hr.leave.approve': 'department' }), { name: 'X', paid: true, annualDays: null }))).toBe(403);
    const x = await app.createType(as('hr', ALL), { name: 'Unpaid', paid: false, annualDays: null });
    expect(await app.updateType(as('hr', ALL), x.id, { annualDays: 2.5 })).toMatchObject({ name: 'Unpaid', paid: false, annualDays: 2.5 });
    expect(await status(app.createType(as('hr', ALL), { name: 'Annual', paid: true, annualDays: 5 }))).toBe(409);
  });
});

describe('cross-tenant', () => {
  it('another tenant sees none of A\'s requests, types or balances, even by id and at tenant scope', async () => {
    const r = await ask('e1', { leaveTypeId: t.sick, ...week(10) });
    const y = as('y', ALL, B);
    expect((await app.requests(y)).map((x) => x.id)).not.toContain(r.id);
    expect((await app.types(y)).map((x) => x.id)).toEqual([t.other]);
    expect(await status(app.cancel(y, r.id))).toBe(404);
    expect(await status(app.balances(y, { employeeId: e.e1 }))).toBe(404);
    expect(await status(app.updateType(y, t.annual, { name: 'stolen' }))).toBe(404);
  });

  it('cannot file a request against another tenant\'s employee or leave type', async () => {
    const y = as('y', ALL, B);
    expect(await status(app.request(y, { employeeId: e.e1, leaveTypeId: t.other, ...week(0), reason: null }))).toBe(404);
    expect(await status(app.request(y, { leaveTypeId: t.annual, ...week(0), reason: null }))).toBe(400);
    // Below the application too: the composite FK refuses a row pointing at A from B.
    await expect(run(B, (tx) => repo.insertRequest(tx, { employeeId: e.y, leaveTypeId: t.annual, ...week(0), days: 5, reason: null })))
      .rejects.toThrow('leave type not found');
    expect(await run(B, (tx) => repo.requests(tx, as('y', ALL, B), null))).toEqual([]);
  });
});
