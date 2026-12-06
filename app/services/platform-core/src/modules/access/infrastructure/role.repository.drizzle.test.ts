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
