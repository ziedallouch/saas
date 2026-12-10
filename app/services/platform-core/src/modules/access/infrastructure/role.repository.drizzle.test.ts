import { randomUUID } from 'node:crypto';
import type { CatalogApi, ErpContext, TxHandle } from '@erp/contracts';
import { TenantConnectionProvider } from '@erp/nest-platform';
import { asTenant, connect, urls } from '@erp/testing';
import { type Client, Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantTxAdapter } from '../../../shared/infrastructure/tenant-tx.adapter';
import { accessApi } from '../application/on-tenant-created';
import { DrizzleRoleRepository } from './role.repository.drizzle';

const pool = new Pool({ connectionString: urls.app, max: 2 });
const tenantTx = new TenantTxAdapter(new TenantConnectionProvider(pool));
const repo = new DrizzleRoleRepository();
const S = `m${randomUUID().slice(0, 8)}`;
const catalog = {
  systemRoles: async () => [
    { name: `${S} Employee`, permissions: [`${S}.leave.read`] },
    { name: `${S} Manager`, permissions: [`${S}.leave.approve`, `${S}.leave.read`] },
  ],
} as CatalogApi;
const api = accessApi(catalog, repo);

const envelope = (over: Partial<ErpContext>): ErpContext => ({
  v: 1, requestId: randomUUID(), issuedAt: 0, expiresAt: 1, subject: { userId: 'u', username: 'u' }, ...over,
});
const staff = envelope({ platform: { roles: ['super-admin'] } });
const tenantCtx = (tenantId: string) =>
  envelope({ tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {} } });

/** The tenant row the way tenancy will insert it (test-only SQL), then fn on the same transaction. */
const newTenant = (id: string, fn: (tx: TxHandle) => Promise<void>) => tenantTx.runForNewTenant(staff, id, async (tx) => {
  await (tx as unknown as PoolClient).query('INSERT INTO platform.tenant (id, name) VALUES ($1, $2)', [id, 'T']);
  await fn(tx);
});

let db: Client;
const [a, b] = [randomUUID(), randomUUID()];
const rows = (t: string) => asTenant(db, t, async () => (await db.query(`
  SELECT r.name, r.is_system, array_agg(rp.permission ORDER BY rp.permission) AS permissions
  FROM platform.role r JOIN platform.role_permission rp ON rp.role_id = r.id
  WHERE r.name LIKE $1 GROUP BY r.name, r.is_system ORDER BY r.name`, [`${S}%`])).rows);

beforeAll(async () => {
  db = await connect(urls.app);
  await newTenant(a, (tx) => api.onTenantCreated(a, tx));
  await newTenant(b, async () => {});
});

afterAll(async () => {
  const m = await connect(urls.migrator);
  for (const t of [a, b]) {
    await asTenant(m, t, async () => {
      await m.query('DELETE FROM platform.role WHERE tenant_id = $1', [t]);
      await m.query('DELETE FROM platform.tenant_user WHERE tenant_id = $1', [t]);
      await m.query('DELETE FROM platform.tenant WHERE id = $1', [t]);
    });
  }
  await m.end();
  await db?.end();
  await pool.end();
});

describe('onTenantCreated', () => {
  it('copies every system role with its permissions on the given tx', async () => {
    expect(await rows(a)).toEqual([
      { name: `${S} Employee`, is_system: true, permissions: [`${S}.leave.read`] },
      { name: `${S} Manager`, is_system: true, permissions: [`${S}.leave.approve`, `${S}.leave.read`] },
    ]);
  });

  it('cannot seed into another tenant than the transaction\'s', async () => {
    const c = randomUUID();
    await expect(newTenant(c, (tx) => api.onTenantCreated(a, tx))).rejects.toMatchObject({ code: '42501' });
  });
});

describe('DrizzleRoleRepository under RLS', () => {
  it('another tenant neither lists nor locks the roles', async () => {
    const [mine] = (await tenantTx.run(tenantCtx(a), (tx) => repo.list(tx))).filter((r) => r.name.startsWith(S));
    expect(mine).toMatchObject({ name: `${S} Employee`, isSystem: true, permissions: [`${S}.leave.read`] });

    expect((await tenantTx.run(tenantCtx(b), (tx) => repo.list(tx))).filter((r) => r.name.startsWith(S))).toEqual([]);
    expect(await tenantTx.run(tenantCtx(b), (tx) => repo.lock(tx, mine.id))).toBeUndefined();
    expect(await rows(b)).toEqual([]);
  });
});

describe('seedSystemRoles rerun (the deploy step on existing tenants)', () => {
  it('adds what the templates gained, keeps what they had, and leaves a custom role of the same name alone', async () => {
    const grown = [
      { name: `${S} Employee`, permissions: [`${S}.leave.read`, `${S}.leave.request`] },
      { name: `${S} Manager`, permissions: [`${S}.leave.approve`, `${S}.leave.read`] },
      { name: `${S} Viewer`, permissions: [`${S}.leave.read`] },
    ];
    await tenantTx.run(tenantCtx(b), (tx) => repo.insert(tx, `${S} Employee`));
    for (const t of [a, b, a]) await tenantTx.run(tenantCtx(t), (tx) => repo.seedSystemRoles(tx, t, grown));

    expect(await rows(a)).toEqual([
      { name: `${S} Employee`, is_system: true, permissions: [`${S}.leave.read`, `${S}.leave.request`] },
      { name: `${S} Manager`, is_system: true, permissions: [`${S}.leave.approve`, `${S}.leave.read`] },
      { name: `${S} Viewer`, is_system: true, permissions: [`${S}.leave.read`] },
    ]);
    // b's own "Employee" is not a system role: it gets no grants and no system twin.
    expect(await rows(b)).toEqual([
      { name: `${S} Manager`, is_system: true, permissions: [`${S}.leave.approve`, `${S}.leave.read`] },
      { name: `${S} Viewer`, is_system: true, permissions: [`${S}.leave.read`] },
    ]);
    const bRoles = (await tenantTx.run(tenantCtx(b), (tx) => repo.list(tx))).filter((r) => r.name === `${S} Employee`);
    expect(bRoles).toEqual([expect.objectContaining({ isSystem: false, permissions: [] })]);
  });
});

describe('setUserRoles and grants', () => {
  /** A tenant user the way tenancy will insert it (test-only SQL). */
  const user = (t: string, status = 'active') => asTenant(db, t, async () => {
    const id = randomUUID();
    await db.query('INSERT INTO platform.tenant_user (id, tenant_id, email, first_name, last_name, status) VALUES ($1, $2, $3, $4, $4, $5)',
      [id, t, `${id}@x.test`, 'U', status]);
    return id;
  });
  const roleId = async (t: string, name: string) =>
    (await tenantTx.run(tenantCtx(t), (tx) => repo.list(tx))).find((r) => r.name === name)!.id;
  const set = (t: string, userId: string, roles: { roleId: string; scope: 'self' | 'tenant' }[]) =>
    tenantTx.run(tenantCtx(t), (tx) => repo.setUserRoles(tx, userId, roles));

  it("replaces the set, and assignments(userId) returns only that user's", async () => {
    const [u, other] = [await user(a), await user(a)];
    const [employee, manager] = [await roleId(a, `${S} Employee`), await roleId(a, `${S} Manager`)];
    await set(a, other, [{ roleId: employee, scope: 'self' }]);
    await set(a, u, [{ roleId: employee, scope: 'self' }]);
    await set(a, u, [{ roleId: manager, scope: 'tenant' }]);

    expect(await tenantTx.run(tenantCtx(a), (tx) => repo.assignments(tx, u)))
      .toEqual([{ userId: u, roleId: manager, roleName: `${S} Manager`, scope: 'tenant' }]);
    await set(a, u, []);
    expect(await tenantTx.run(tenantCtx(a), (tx) => repo.assignments(tx, u))).toEqual([]);
  });

  it("another tenant's role or user, or an unknown one, is a 23503 naming the foreign key", async () => {
    const [u, theirs] = [await user(a), await user(b)];
    const bRole = (await tenantTx.run(tenantCtx(b), (tx) => repo.insert(tx, `${S} b-only`)))!;
    const employee = await roleId(a, `${S} Employee`);
    const role = { code: '23503', constraint: 'user_role_tenant_id_role_id_fkey' };
    const usr = { code: '23503', constraint: 'user_role_user_fk' };

    await expect(set(a, u, [{ roleId: bRole, scope: 'self' }])).rejects.toMatchObject(role);
    await expect(set(a, u, [{ roleId: randomUUID(), scope: 'self' }])).rejects.toMatchObject(role);
    await expect(set(a, theirs, [{ roleId: employee, scope: 'self' }])).rejects.toMatchObject(usr);
    await expect(set(a, randomUUID(), [{ roleId: employee, scope: 'self' }])).rejects.toMatchObject(usr);
    expect(await tenantTx.run(tenantCtx(b), (tx) => repo.assignments(tx, theirs))).toEqual([]);
  });

  it("a disabled user's roles grant nothing, and grants are per tenant", async () => {
    const [u, off] = [await user(a), await user(a, 'disabled')];
    const manager = await roleId(a, `${S} Manager`);
    for (const id of [u, off]) await set(a, id, [{ roleId: manager, scope: 'tenant' }]);
    const grants = (t: string, id: string) => tenantTx.run(tenantCtx(t), (tx) => repo.grants(tx, id));

    expect((await grants(a, u)).filter((g) => g.permission.startsWith(S))).toEqual([
      { permission: `${S}.leave.approve`, scope: 'tenant' }, { permission: `${S}.leave.read`, scope: 'tenant' },
    ]);
    expect(await grants(a, off)).toEqual([]);
    expect(await grants(b, u)).toEqual([]);
  });
});

describe('facts for the approval engine', () => {
  const user = (t: string, status = 'active') => asTenant(db, t, async () => {
    const id = randomUUID();
    await db.query('INSERT INTO platform.tenant_user (id, tenant_id, email, first_name, last_name, status) VALUES ($1, $2, $3, $4, $4, $5)',
      [id, t, `${id}@x.test`, 'U', status]);
    return id;
  });
  const roleId = async (t: string, name: string) =>
    (await tenantTx.run(tenantCtx(t), (tx) => repo.list(tx))).find((r) => r.name === name)!.id;

  it('disabled names only the disabled logins of this tenant', async () => {
    const [on, off, unknown] = [await user(a), await user(a, 'disabled'), randomUUID()];
    expect(await tenantTx.run(tenantCtx(a), (tx) => api.disabled([on, off, unknown], tx))).toEqual([off]);
    expect(await tenantTx.run(tenantCtx(b), (tx) => api.disabled([off], tx))).toEqual([]);
    expect(await tenantTx.run(tenantCtx(a), (tx) => api.disabled([], tx))).toEqual([]);
  });
  const byUser = (x: { userId: string }, y: { userId: string }) => x.userId.localeCompare(y.userId);

  it('permissionHolders keeps the widest scope, per tenant', async () => {
    const [wide, narrow, none] = [await user(a), await user(a), await user(a)];
    const [manager, employee] = [await roleId(a, `${S} Manager`), await roleId(a, `${S} Employee`)];
    const second = (await tenantTx.run(tenantCtx(a), (tx) => repo.insert(tx, `${S} Second`)))!;
    await tenantTx.run(tenantCtx(a), (tx) => repo.addPermissions(tx, second, [`${S}.leave.approve`]));
    const set = (id: string, roles: { roleId: string; scope: 'self' | 'department' | 'tenant' }[]) =>
      tenantTx.run(tenantCtx(a), (tx) => repo.setUserRoles(tx, id, roles));
    await set(wide, [{ roleId: manager, scope: 'self' }, { roleId: second, scope: 'tenant' }]);
    await set(narrow, [{ roleId: manager, scope: 'department' }]);
    await set(none, [{ roleId: employee, scope: 'tenant' }]); // Employee lacks the approve permission
    const held = (t: string) => tenantTx.run(tenantCtx(t), (tx) => api.permissionHolders(`${S}.leave.approve`, tx));
    expect((await held(a)).filter((h) => ([wide, narrow, none] as string[]).includes(h.userId)).sort(byUser)).toEqual([{ userId: wide, scope: 'tenant' }, { userId: narrow, scope: 'department' }].sort(byUser));
    expect(await held(b)).toEqual([]);
  });

  it('roles lists roles without holders too', async () => {
    const mine = (await tenantTx.run(tenantCtx(a), (tx) => api.roles(tx))).filter((r) => r.name.startsWith(S));
    expect(mine.map((r) => r.name)).toEqual(expect.arrayContaining([`${S} Employee`, `${S} Manager`, `${S} Viewer`]));
    expect(Object.keys(mine[0]).sort()).toEqual(['id', 'name', 'permissions']);
    expect(mine.find((r) => r.name === `${S} Manager`)!.permissions).toContain(`${S}.leave.approve`);
    expect(await tenantTx.run(tenantCtx(b), (tx) => api.roles(tx))).toEqual(expect.not.arrayContaining([expect.objectContaining({ name: `${S} Second` })]));
  });
});
