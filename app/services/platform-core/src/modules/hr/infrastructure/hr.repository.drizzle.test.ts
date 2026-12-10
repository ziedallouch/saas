import { randomUUID } from 'node:crypto';
import type { ErpContext, Scope, TxHandle } from '@erp/contracts';
import { TenantConnectionProvider } from '@erp/nest-platform';
import { asTenant, connect, urls } from '@erp/testing';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantTxAdapter } from '../../../shared/infrastructure/tenant-tx.adapter';
import { HrConflict, HrInvalid } from '../domain/hr';
import { DrizzleHrRepository } from './hr.repository.drizzle';

// Against the dev database as erp_app: RLS picks the tenant, scopeFilter the rows within it,
// including the recursive department walk on hr.department itself.

const pool = new Pool({ connectionString: urls.app, max: 2 });
const tenantTx = new TenantTxAdapter(new TenantConnectionProvider(pool));
const repo = new DrizzleHrRepository();
const [A, B] = [randomUUID(), randomUUID()];

const ctx = (tenantId: string, scopes: Record<string, Scope> = {}, who: { employeeId?: string; departmentId?: string } = {}): ErpContext => ({
  v: 1, requestId: randomUUID(), issuedAt: 0, expiresAt: 1, subject: { userId: 'u', username: 'u' },
  tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: Object.keys(scopes), scopes, ...who },
});
const inA = <T>(fn: (tx: TxHandle) => Promise<T>) => tenantTx.run(ctx(A), fn);
const inB = <T>(fn: (tx: TxHandle) => Promise<T>) => tenantTx.run(ctx(B), fn);

const d: Record<string, string> = {}; // department ids by name
const e: Record<string, string> = {}; // employee ids by first name
const userOfE1 = randomUUID();
const person = (firstName: string, departmentId: string, extra: { managerId?: string; userId?: string } = {}) => ({
  firstName, lastName: 'Test', email: `${firstName}@t.test`, jobTitle: null, departmentId, hireDate: '2026-01-01',
  managerId: extra.managerId ?? null, userId: extra.userId ?? null,
});

beforeAll(async () => {
  const staff: ErpContext = { v: 1, requestId: 'r', issuedAt: 0, expiresAt: 1, subject: { userId: 's', username: 's' }, platform: { roles: ['super-admin'] } };
  for (const t of [A, B]) {
    await tenantTx.runForNewTenant(staff, t, async (tx) => {
      await (tx as unknown as PoolClient).query('INSERT INTO platform.tenant (id, name) VALUES ($1, $2)', [t, 'hr-test']);
    });
  }
  // A: root ← a ← a1, root ← b. B: x.
  await inA(async (tx) => {
    d.root = await repo.insertDepartment(tx, { name: 'root', parentId: null });
    d.a = await repo.insertDepartment(tx, { name: 'a', parentId: d.root });
    d.a1 = await repo.insertDepartment(tx, { name: 'a1', parentId: d.a });
    d.b = await repo.insertDepartment(tx, { name: 'b', parentId: d.root });
    e.boss = await repo.insertEmployee(tx, person('boss', d.root));
    e.mgr = await repo.insertEmployee(tx, person('mgr', d.a, { managerId: e.boss }));
    e.e1 = await repo.insertEmployee(tx, person('e1', d.a1, { managerId: e.mgr, userId: userOfE1 }));
    e.e2 = await repo.insertEmployee(tx, person('e2', d.b, { managerId: e.boss }));
  });
  await inB(async (tx) => {
    d.x = await repo.insertDepartment(tx, { name: 'x', parentId: null });
    e.y = await repo.insertEmployee(tx, person('y', d.x));
  });
});

afterAll(async () => {
  const m = await connect(urls.migrator);
  for (const t of [A, B]) {
    await asTenant(m, t, async () => {
      for (const table of ['hr.contract', 'hr.department_manager', 'hr.employee', 'hr.department', 'platform.tenant_user']) await m.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [t]);
      await m.query('DELETE FROM platform.tenant WHERE id = $1', [t]);
    });
  }
  await m.end();
  await pool.end();
});

const names = (rows: { firstName?: string; name?: string }[]) => rows.map((r) => r.firstName ?? r.name).sort();

describe('scope on top of RLS', () => {
  it('department scope reaches the department and its subtree, not a sibling or the parent', async () => {
    const c = ctx(A, { 'hr.employee.read': 'department', 'hr.department.read': 'department' }, { employeeId: e.mgr, departmentId: d.a });
    expect(names(await tenantTx.run(c, (tx) => repo.employees(tx, { ctx: c, permission: 'hr.employee.read' })))).toEqual(['e1', 'mgr']);
    expect(names(await tenantTx.run(c, (tx) => repo.departments(tx, { ctx: c, permission: 'hr.department.read' })))).toEqual(['a', 'a1']);
    expect(await tenantTx.run(c, (tx) => repo.employees(tx, { ctx: c, permission: 'hr.employee.read' }, e.e2))).toEqual([]);
  });

  it('self scope reaches only the caller; on departments, nothing', async () => {
    const c = ctx(A, { 'hr.employee.read': 'self', 'hr.department.read': 'self' }, { employeeId: e.e1, departmentId: d.a1 });
    expect(names(await tenantTx.run(c, (tx) => repo.employees(tx, { ctx: c, permission: 'hr.employee.read' })))).toEqual(['e1']);
    expect(await tenantTx.run(c, (tx) => repo.departments(tx, { ctx: c, permission: 'hr.department.read' }))).toEqual([]);
  });

  it('fails closed: permission not held, or the scope\'s id missing', async () => {
    const none = ctx(A);
    expect(await tenantTx.run(none, (tx) => repo.employees(tx, { ctx: none, permission: 'hr.employee.read' }))).toEqual([]);
    const noDept = ctx(A, { 'hr.employee.read': 'department' });
    expect(await tenantTx.run(noDept, (tx) => repo.employees(tx, { ctx: noDept, permission: 'hr.employee.read' }))).toEqual([]);
  });
});

describe('cross-tenant', () => {
  it('tenant scope sees every row of its own tenant and none of another\'s, even by id', async () => {
    const a = ctx(A, { 'hr.employee.read': 'tenant', 'hr.department.read': 'tenant' });
    const b = ctx(B, { 'hr.employee.read': 'tenant', 'hr.department.read': 'tenant' });
    expect(names(await tenantTx.run(a, (tx) => repo.employees(tx, { ctx: a, permission: 'hr.employee.read' })))).toEqual(['boss', 'e1', 'e2', 'mgr']);
    expect(names(await tenantTx.run(b, (tx) => repo.employees(tx, { ctx: b, permission: 'hr.employee.read' })))).toEqual(['y']);
    expect(await tenantTx.run(b, (tx) => repo.employees(tx, { ctx: b, permission: 'hr.employee.read' }, e.mgr))).toEqual([]);
    expect(await tenantTx.run(b, (tx) => repo.departments(tx, { ctx: b, permission: 'hr.department.read' }, d.a))).toEqual([]);
    expect(await inB((tx) => repo.contracts(tx, e.e1))).toEqual([]);
    expect(await inB((tx) => repo.employeeByUser(tx, userOfE1))).toBeUndefined();
  });

  it('cannot point at another tenant\'s department, manager or employee', async () => {
    await expect(inB((tx) => repo.insertEmployee(tx, person('z', d.a)))).rejects.toThrow(new HrInvalid('department not found'));
    await expect(inB((tx) => repo.insertEmployee(tx, person('z', d.x, { managerId: e.boss })))).rejects.toThrow(new HrInvalid('manager not found'));
    await expect(inB((tx) => repo.insertDepartment(tx, { name: 'z', parentId: d.root }))).rejects.toThrow(new HrInvalid('parent department not found'));
    await expect(inB((tx) => repo.insertContract(tx, { employeeId: e.e1, type: 'permanent', startDate: '2026-01-01', endDate: null })))
      .rejects.toBeInstanceOf(HrInvalid);
  });

  it('cannot update or delete another tenant\'s rows', async () => {
    await inB((tx) => repo.updateEmployee(tx, e.e1, { firstName: 'stolen' }));
    await inB((tx) => repo.deleteDepartment(tx, d.a1));
    const a = ctx(A, { 'hr.employee.read': 'tenant' });
    const [e1] = await tenantTx.run(a, (tx) => repo.employees(tx, { ctx: a, permission: 'hr.employee.read' }, e.e1));
    expect(e1.firstName).toBe('e1');
    expect((await inA((tx) => repo.lockDepartmentTree(tx))).has(d.a1)).toBe(true);
  });
});

describe('people directory and integrity', () => {
  it('whoIs answers for an active linked employee, in its own tenant only', async () => {
    expect(await inA((tx) => repo.whoIs(tx, userOfE1))).toEqual({ employeeId: e.e1, departmentId: d.a1 });
    expect(await inB((tx) => repo.whoIs(tx, userOfE1))).toBeNull();
    expect(await inA((tx) => repo.whoIs(tx, randomUUID()))).toBeNull();
  });

  it('whoIs ignores an employee who left: no self or department scope through a closed record', async () => {
    const login = randomUUID();
    const gone = await inA((tx) => repo.insertEmployee(tx, person('gone', d.b, { userId: login })));
    await inA((tx) => repo.updateEmployee(tx, gone, { status: 'left', leftOn: '2026-03-01' }));
    expect(await inA((tx) => repo.whoIs(tx, login))).toBeNull();
    expect((await inA((tx) => repo.employeeByUser(tx, login)))?.status).toBe('left');
  });

  it('a login links to one employee per tenant; a sibling name is unique', async () => {
    await expect(inA((tx) => repo.insertEmployee(tx, person('dup', d.a, { userId: userOfE1 })))).rejects.toBeInstanceOf(HrConflict);
    await expect(inA((tx) => repo.insertDepartment(tx, { name: 'a1', parentId: d.a }))).rejects.toBeInstanceOf(HrConflict);
    await expect(inA((tx) => repo.insertDepartment(tx, { name: 'root', parentId: null }))).rejects.toBeInstanceOf(HrConflict);
  });

  it('a department with employees or children is not deleted', async () => {
    await expect(inA((tx) => repo.deleteDepartment(tx, d.a1))).rejects.toThrow('the department still has employees or child departments');
    await expect(inA((tx) => repo.deleteDepartment(tx, d.root))).rejects.toBeInstanceOf(HrConflict);
  });
});

describe('facts for the approval engine', () => {
  it('requester returns the chain root-ward with managers\' logins', async () => {
    const [uMgr, uBoss] = [randomUUID(), randomUUID()];
    await inA(async (tx) => {
      await repo.updateEmployee(tx, e.mgr, { userId: uMgr });
      await repo.updateEmployee(tx, e.boss, { userId: uBoss });
      await repo.setDepartmentManager(tx, d.a, e.mgr);
      await repo.setDepartmentManager(tx, d.root, e.boss);
    });
    expect(await inA((tx) => repo.requester(tx, e.e1))).toEqual({
      employeeId: e.e1, userId: userOfE1, status: 'active', managerUserId: uMgr,
      chain: [
        { departmentId: d.a1, managerEmployeeId: null, managerUserId: null },
        { departmentId: d.a, managerEmployeeId: e.mgr, managerUserId: uMgr },
        { departmentId: d.root, managerEmployeeId: e.boss, managerUserId: uBoss },
      ],
    });
    expect(await inA((tx) => repo.requester(tx, randomUUID()))).toBeNull();
    expect(await inB((tx) => repo.requester(tx, e.e1))).toBeNull(); // another tenant's employee
  });

  it('a manager who left yields managerUserId null', async () => {
    const login = randomUUID();
    const m = await inA((tx) => repo.insertEmployee(tx, person('leaver', d.b, { userId: login })));
    const w = await inA((tx) => repo.insertEmployee(tx, person('worker', d.b, { managerId: m })));
    await inA((tx) => repo.setDepartmentManager(tx, d.b, m));
    await inA((tx) => repo.updateEmployee(tx, m, { status: 'left', leftOn: '2026-03-01' }));
    const r = await inA((tx) => repo.requester(tx, w));
    expect(r?.managerUserId).toBeNull();
    expect(r?.chain[0]).toEqual({ departmentId: d.b, managerEmployeeId: m, managerUserId: null });
  });

  /** A tenant login in A, the way tenancy inserts it (test-only SQL). */
  const login = (status: 'active' | 'disabled') => inA(async (tx) => {
    const id = randomUUID();
    await (tx as unknown as PoolClient).query("INSERT INTO platform.tenant_user (id, tenant_id, email, first_name, last_name, status) VALUES ($1, current_setting('app.tenant_id')::uuid, $2, 'U', 'Ser', $3)", [id, `${id}@t.test`, status]);
    return id;
  });

  it('a manager whose login is disabled yields managerUserId null, like holders()', async () => {
    const off = await login('disabled');
    const m = await inA((tx) => repo.insertEmployee(tx, person('disabledMgr', d.b, { userId: off })));
    const w = await inA((tx) => repo.insertEmployee(tx, person('worker2', d.b, { managerId: m })));
    await inA((tx) => repo.setDepartmentManager(tx, d.b, m));
    const r = await inA((tx) => repo.requester(tx, w));
    expect(r?.managerUserId).toBeNull();
    expect(r?.chain[0]).toEqual({ departmentId: d.b, managerEmployeeId: m, managerUserId: null });
  });

  it('usersOf returns null for a disabled login, the login for an active one', async () => {
    const [off, on] = [await login('disabled'), await login('active')];
    const a = await inA((tx) => repo.insertEmployee(tx, person('offUser', d.b, { userId: off })));
    const b = await inA((tx) => repo.insertEmployee(tx, person('onUser', d.b, { userId: on })));
    expect(await inA((tx) => repo.usersOf(tx, [a, b]))).toEqual({ [a]: null, [b]: on });
  });

  it('usersOf and departmentsOf map every requested id, null when unusable; never across tenants', async () => {
    const ghost = randomUUID();
    expect(await inA((tx) => repo.usersOf(tx, [e.e1, e.e2, ghost]))).toEqual({ [e.e1]: userOfE1, [e.e2]: null, [ghost]: null });
    expect(await inB((tx) => repo.usersOf(tx, [e.e1]))).toEqual({ [e.e1]: null });
    expect(await inA((tx) => repo.departmentsOf(tx, [userOfE1, ghost]))).toEqual({ [userOfE1]: d.a1, [ghost]: null });
    expect(await inB((tx) => repo.departmentsOf(tx, [userOfE1]))).toEqual({ [userOfE1]: null });
    const login = randomUUID();
    const gone = await inA((tx) => repo.insertEmployee(tx, person('gone2', d.b, { userId: login })));
    await inA((tx) => repo.updateEmployee(tx, gone, { status: 'left', leftOn: '2026-03-01' }));
    expect(await inA((tx) => repo.usersOf(tx, [gone]))).toEqual({ [gone]: null });
    expect(await inA((tx) => repo.departmentsOf(tx, [login]))).toEqual({ [login]: null });
  });

  it('directory lists this tenant\'s employees and departments only', async () => {
    expect(await inB((tx) => repo.directory(tx))).toEqual({
      employees: [{ id: e.y, name: 'y Test' }], departments: [{ id: d.x, name: 'x', parentId: null }],
    });
  });
});
