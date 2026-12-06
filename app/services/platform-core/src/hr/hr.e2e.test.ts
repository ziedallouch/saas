import { randomUUID } from 'node:crypto';
import { permissionsKey, type Scope } from '@erp/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, envelope, login as newLogin, platform, REDIS_URL, startApp } from '../e2e-harness';
import { createRedis } from '../shared/infrastructure/entitlement-cache';

startApp();

let redis: ReturnType<typeof createRedis>;
beforeAll(async () => {
  redis = createRedis(REDIS_URL);
  await new Promise((ok) => redis.once('ready', ok));
});
afterAll(() => redis?.disconnect());

const ALL = ['hr.employee.read', 'hr.employee.write', 'hr.department.read', 'hr.department.write'];
const newTenant = async () => (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'HR e2e' })).body.id as string;

/** A tenant user as the gateway would mint them; features and scopes are given, not resolved. */
const user = (tenantId: string, o: { scope?: Scope; permissions?: string[]; features?: string[]; userId?: string; departmentId?: string; employeeId?: string } = {}) => {
  const permissions = o.permissions ?? ALL;
  return envelope({
    subject: { userId: o.userId ?? randomUUID(), username: 'u' },
    tenant: {
      tenantId, isolationMode: 'shared', status: 'active', features: o.features ?? ['hr.employee'], permissions,
      scopes: Object.fromEntries(permissions.map((p) => [p, o.scope ?? 'tenant'])), departmentId: o.departmentId, employeeId: o.employeeId,
    },
  });
};
const person = (departmentId: string, extra: object = {}) =>
  ({ firstName: 'Ada', lastName: 'Lovelace', email: 'ada@t.test', departmentId, hireDate: '2026-01-05', ...extra });

describe('HR guards', () => {
  it('not entitled → FEATURE_NOT_ENTITLED; permission missing → PERMISSION_DENIED, checked first', async () => {
    const t = await newTenant();
    expect((await call('GET', '/hr/employees', user(t, { features: [] }))).body.error.code).toBe('FEATURE_NOT_ENTITLED');
    expect((await call('GET', '/hr/me', user(t, { features: [] }))).body.error.code).toBe('FEATURE_NOT_ENTITLED');
    const noPerm = await call('GET', '/hr/employees', user(t, { features: [], permissions: ['hr.department.read'] }));
    expect(noPerm).toMatchObject({ status: 403, body: { error: { code: 'PERMISSION_DENIED' } } });
    expect((await call('POST', '/hr/departments', user(t, { permissions: ['hr.department.read'] }), { name: 'X' })).body.error.code)
      .toBe('PERMISSION_DENIED');
  });
});

describe('HR logins', () => {
  it('lists the tenant sign-in accounts to whoever may write employees, not only the tenant-admin', async () => {
    const t = await newTenant();
    const id = await newLogin(t, 'Ada', 'Lovelace');
    expect(await call('GET', '/hr/logins', user(t))).toMatchObject({
      status: 200, body: [{ id, email: `${id}@t.test`, firstName: 'Ada', lastName: 'Lovelace', status: 'active' }],
    });
    expect((await call('GET', '/hr/logins', user(t, { permissions: ['hr.employee.read'] }))).status).toBe(403);
    expect((await call('GET', '/hr/logins', user(t, { scope: 'self' }))).status).toBe(403);
    expect((await call('GET', '/hr/logins', user(await newTenant()))).body).toEqual([]); // RLS: another tenant's logins are invisible
  });

  it('a link must name one of this tenant\'s logins: unknown or another tenant\'s → 400, on create and on update', async () => {
    const [t, t2] = [await newTenant(), await newTenant()];
    const admin = user(t);
    const d = (await call('POST', '/hr/departments', admin, { name: 'D' })).body;
    const notFound = { status: 400, body: { error: { message: 'login not found' } } };
    for (const userId of [randomUUID(), await newLogin(t2)]) {
      expect(await call('POST', '/hr/employees', admin, person(d.id, { userId }))).toMatchObject(notFound);
    }
    const ada = (await call('POST', '/hr/employees', admin, person(d.id))).body;
    expect(await call('PATCH', `/hr/employees/${ada.id}`, admin, { userId: randomUUID() })).toMatchObject(notFound);
    expect((await call('PATCH', `/hr/employees/${ada.id}`, admin, { userId: null })).status).toBe(200);
  });

  it('one login links to at most one employee: create and relink → 409; unlink frees it for a rehire', async () => {
    const t = await newTenant();
    const admin = user(t);
    const d = (await call('POST', '/hr/departments', admin, { name: 'D' })).body;
    const login = await newLogin(t);
    const ada = (await call('POST', '/hr/employees', admin, person(d.id, { userId: login }))).body;
    const linked = { status: 409, body: { error: { message: 'this login is already linked to another employee' } } };

    expect(await call('POST', '/hr/employees', admin, person(d.id, { userId: login }))).toMatchObject(linked);
    const bob = (await call('POST', '/hr/employees', admin, person(d.id, { firstName: 'Bob' }))).body;
    expect(await call('PATCH', `/hr/employees/${bob.id}`, admin, { userId: login })).toMatchObject(linked);
    expect((await call('PATCH', `/hr/employees/${ada.id}`, admin, { userId: login })).status).toBe(200); // same record: no-op

    // Rehire: the person left, the old record keeps the login until it is unlinked.
    await call('PATCH', `/hr/employees/${ada.id}`, admin, { status: 'left', leftOn: '2026-06-30' });
    expect(await call('PATCH', `/hr/employees/${bob.id}`, admin, { userId: login })).toMatchObject(linked);
    expect((await call('PATCH', `/hr/employees/${ada.id}`, admin, { userId: null })).body.userId).toBeNull();
    expect((await call('PATCH', `/hr/employees/${bob.id}`, admin, { userId: login })).body.userId).toBe(login);
    expect(await call('GET', '/hr/me', user(t, { userId: login, permissions: [] }))).toMatchObject({ status: 200, body: { id: bob.id } });
  });
});

describe('HR happy path', () => {
  it('department → employee → contract, then /hr/me and /permissions for the linked login', async () => {
    const t = await newTenant();
    const admin = user(t);
    const root = await call('POST', '/hr/departments', admin, { name: 'Company' });
    expect(root).toMatchObject({ status: 201, body: { name: 'Company', parentId: null } });
    const eng = (await call('POST', '/hr/departments', admin, { name: 'Engineering', parentId: root.body.id })).body;
    expect((await call('GET', '/hr/departments', admin)).body.map((d: { name: string }) => d.name)).toEqual(['Company', 'Engineering']);

    const login = await newLogin(t);
    const ada = await call('POST', '/hr/employees', admin, person(eng.id, { userId: login }));
    expect(ada).toMatchObject({ status: 201, body: { userId: login, departmentId: eng.id, status: 'active', leftOn: null, hireDate: '2026-01-05' } });

    expect((await call('POST', `/hr/employees/${ada.body.id}/contracts`, admin, { type: 'fixed_term', startDate: '2026-01-05' })).status).toBe(400);
    const c = await call('POST', `/hr/employees/${ada.body.id}/contracts`, admin, { type: 'fixed_term', startDate: '2026-01-05', endDate: '2026-12-31' });
    expect(c).toMatchObject({ status: 201, body: { employeeId: ada.body.id, type: 'fixed_term', endDate: '2026-12-31' } });
    expect((await call('GET', `/hr/employees/${ada.body.id}/contracts`, admin)).body).toEqual([c.body]);

    // Self-access: the feature only, no hr permission at all.
    const me = user(t, { userId: login, permissions: [] });
    expect(await call('GET', '/hr/me', me)).toMatchObject({ status: 200, body: { id: ada.body.id } });
    expect((await call('GET', '/hr/me', user(t, { permissions: [] }))).status).toBe(404);
    expect(await call('GET', '/permissions', me)).toMatchObject({ status: 200, body: { employeeId: ada.body.id, departmentId: eng.id } });
  });
});

describe('HR rules over HTTP', () => {
  it('cycles → 409, department in use → 409, leaving keeps the records and closes them', async () => {
    const t = await newTenant();
    const admin = user(t);
    const root = (await call('POST', '/hr/departments', admin, { name: 'Company' })).body;
    const sub = (await call('POST', '/hr/departments', admin, { name: 'Ops', parentId: root.id })).body;
    expect((await call('PATCH', `/hr/departments/${root.id}`, admin, { parentId: sub.id })).status).toBe(409);
    expect((await call('PATCH', `/hr/departments/${root.id}`, admin, { parentId: root.id })).status).toBe(409);

    const boss = (await call('POST', '/hr/employees', admin, person(root.id))).body;
    const mid = (await call('POST', '/hr/employees', admin, person(sub.id, { managerId: boss.id }))).body;
    const low = (await call('POST', '/hr/employees', admin, person(sub.id, { managerId: mid.id }))).body;
    expect((await call('PATCH', `/hr/employees/${boss.id}`, admin, { managerId: low.id })).status).toBe(409);
    expect((await call('PATCH', `/hr/employees/${boss.id}`, admin, { managerId: boss.id })).status).toBe(409);

    expect((await call('DELETE', `/hr/departments/${sub.id}`, admin)).status).toBe(409);
    expect((await call('DELETE', `/hr/departments/${root.id}`, admin)).status).toBe(409);

    expect((await call('PATCH', `/hr/employees/${low.id}`, admin, { status: 'left' })).status).toBe(400);
    const left = await call('PATCH', `/hr/employees/${low.id}`, admin, { status: 'left', leftOn: '2026-06-30' });
    expect(left).toMatchObject({ status: 200, body: { status: 'left', leftOn: '2026-06-30' } });
    expect((await call('POST', `/hr/employees/${low.id}/contracts`, admin, { type: 'permanent', startDate: '2026-07-01' })).status).toBe(409);
    expect((await call('GET', `/hr/employees/${low.id}`, admin)).body.status).toBe('left');

    const empty = (await call('POST', '/hr/departments', admin, { name: 'Empty', parentId: root.id })).body;
    expect((await call('DELETE', `/hr/departments/${empty.id}`, admin)).status).toBe(204);
  });

  it('department scope: outside the subtree is 404; pointing outside it reads as not found (400)', async () => {
    const t = await newTenant();
    const admin = user(t);
    const root = (await call('POST', '/hr/departments', admin, { name: 'Company' })).body;
    const a = (await call('POST', '/hr/departments', admin, { name: 'A', parentId: root.id })).body;
    const b = (await call('POST', '/hr/departments', admin, { name: 'B', parentId: root.id })).body;
    const inA = (await call('POST', '/hr/employees', admin, person(a.id))).body;
    const inB = (await call('POST', '/hr/employees', admin, person(b.id))).body;

    const lead = user(t, { scope: 'department', departmentId: a.id });
    expect((await call('GET', '/hr/employees', lead)).body.map((e: { id: string }) => e.id)).toEqual([inA.id]);
    expect((await call('GET', `/hr/employees/${inB.id}`, lead)).status).toBe(404);
    expect((await call('PATCH', `/hr/employees/${inB.id}`, lead, { jobTitle: 'x' })).status).toBe(404);
    expect((await call('GET', `/hr/employees/${inB.id}/contracts`, lead)).status).toBe(404);
    const moved = await call('PATCH', `/hr/employees/${inA.id}`, lead, { departmentId: b.id });
    expect(moved).toMatchObject({ status: 400, body: { error: { message: 'department not found' } } });
    expect((await call('POST', '/hr/employees', lead, person(b.id))).body.error.message).toBe('department not found');
    // Manager outside the write scope: the same answer as an id that does not exist.
    for (const managerId of [inB.id, randomUUID()]) {
      expect(await call('PATCH', `/hr/employees/${inA.id}`, lead, { managerId })).toMatchObject({ status: 400, body: { error: { message: 'manager not found' } } });
      expect((await call('POST', '/hr/employees', lead, person(a.id, { managerId }))).body.error.message).toBe('manager not found');
    }
    expect((await call('PATCH', `/hr/employees/${inB.id}`, admin, { managerId: inA.id })).status).toBe(200); // tenant scope: anyone
    expect((await call('GET', `/hr/employees/${inA.id}`, admin)).body.departmentId).toBe(a.id); // rolled back
    expect((await call('GET', '/hr/departments', lead)).body.map((d: { name: string }) => d.name)).toEqual(['A']);
  });

  it('another tenant\'s employees and departments are not found', async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    const dept = (await call('POST', '/hr/departments', user(t1), { name: 'Company' })).body;
    const emp = (await call('POST', '/hr/employees', user(t1), person(dept.id))).body;
    const other = user(t2);
    expect((await call('GET', `/hr/employees/${emp.id}`, other)).status).toBe(404);
    expect((await call('PATCH', `/hr/employees/${emp.id}`, other, { jobTitle: 'x' })).status).toBe(404);
    expect((await call('POST', `/hr/employees/${emp.id}/contracts`, other, { type: 'permanent', startDate: '2026-01-01' })).status).toBe(404);
    expect((await call('PATCH', `/hr/departments/${dept.id}`, other, { name: 'x' })).status).toBe(404);
    expect((await call('DELETE', `/hr/departments/${dept.id}`, other)).status).toBe(404);
    expect((await call('POST', '/hr/employees', other, person(dept.id))).status).toBe(400); // composite FK: not found
    expect((await call('GET', '/hr/employees', other)).body).toEqual([]);
    expect((await call('GET', '/hr/departments', other)).body).toEqual([]);
  });

  it('a change to an employee\'s login, department or status busts that login\'s cached permissions', async () => {
    const t = await newTenant();
    const admin = user(t);
    const [d1, d2] = [(await call('POST', '/hr/departments', admin, { name: 'D1' })).body, (await call('POST', '/hr/departments', admin, { name: 'D2' })).body];
    const login = await newLogin(t);
    const emp = (await call('POST', '/hr/employees', admin, person(d1.id, { userId: login }))).body;
    const key = permissionsKey(t, login);

    await redis.set(key, 'stale');
    await call('PATCH', `/hr/employees/${emp.id}`, admin, { jobTitle: 'Engineer' });
    expect(await redis.exists(key)).toBe(1);
    await call('PATCH', `/hr/employees/${emp.id}`, admin, { departmentId: d2.id });
    expect(await redis.exists(key)).toBe(0);

    const next = await newLogin(t);
    await redis.mset(key, 'stale', permissionsKey(t, next), 'stale');
    await call('PATCH', `/hr/employees/${emp.id}`, admin, { userId: next });
    expect([await redis.exists(key), await redis.exists(permissionsKey(t, next))]).toEqual([0, 0]);
  });

  it('a department-scoped writer cannot move their scope root, nor create at the top or outside the subtree', async () => {
    const t = await newTenant();
    const admin = user(t);
    const root = (await call('POST', '/hr/departments', admin, { name: 'Company' })).body;
    const a = (await call('POST', '/hr/departments', admin, { name: 'A', parentId: root.id })).body;
    const a1 = (await call('POST', '/hr/departments', admin, { name: 'A1', parentId: a.id })).body;
    const b = (await call('POST', '/hr/departments', admin, { name: 'B', parentId: root.id })).body;
    const lead = user(t, { scope: 'department', departmentId: a.id });

    expect(await call('PATCH', `/hr/departments/${a.id}`, lead, { parentId: b.id })).toMatchObject({ status: 400, body: { error: { message: 'parent department not found' } } });
    expect((await call('PATCH', `/hr/departments/${a.id}`, lead, { parentId: null })).body.error.code).toBe('PERMISSION_DENIED');
    expect((await call('PATCH', `/hr/departments/${a1.id}`, lead, { parentId: b.id })).status).toBe(400);
    expect((await call('POST', '/hr/departments', lead, { name: 'Top' })).status).toBe(403);
    expect((await call('POST', '/hr/departments', lead, { name: 'Under B', parentId: b.id })).status).toBe(400);
    expect((await call('POST', '/hr/departments', lead, { name: 'A2', parentId: a.id })).status).toBe(201);
    expect((await call('GET', `/hr/departments`, admin)).body.find((d: { id: string }) => d.id === a.id).parentId).toBe(root.id);
    expect((await call('PATCH', `/hr/departments/${a1.id}`, admin, { parentId: null })).status).toBe(200); // tenant scope may
  });

  it('a self-scoped writer edits their own record but cannot change what decides their scope', async () => {
    const t = await newTenant();
    const admin = user(t);
    const [d1, d2] = [(await call('POST', '/hr/departments', admin, { name: 'D1' })).body, (await call('POST', '/hr/departments', admin, { name: 'D2' })).body];
    const boss = (await call('POST', '/hr/employees', admin, person(d2.id))).body;
    const login = await newLogin(t);
    const me = (await call('POST', '/hr/employees', admin, person(d1.id, { userId: login }))).body;
    const self = user(t, { scope: 'self', userId: login, employeeId: me.id, departmentId: d1.id });

    for (const change of [{ departmentId: d2.id }, { userId: randomUUID() }, { status: 'left', leftOn: '2026-06-30' }, { managerId: boss.id }]) {
      expect((await call('PATCH', `/hr/employees/${me.id}`, self, change)).body.error.code).toBe('PERMISSION_DENIED');
    }
    expect(await call('PATCH', `/hr/employees/${me.id}`, self, { jobTitle: 'Engineer' })).toMatchObject({ status: 200, body: { jobTitle: 'Engineer', departmentId: d1.id } });
    expect((await call('PATCH', `/hr/employees/${boss.id}`, self, { jobTitle: 'x' })).status).toBe(404);
    expect((await call('POST', '/hr/employees', self, person(d1.id))).status).toBe(403);
  });
});
