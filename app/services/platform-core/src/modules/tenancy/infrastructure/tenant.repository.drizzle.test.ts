import { randomUUID } from 'node:crypto';
import type { ErpContext, TxHandle } from '@erp/contracts';
import { TenantConnectionProvider } from '@erp/nest-platform';
import { asTenant, connect, urls } from '@erp/testing';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantTxAdapter } from '../../../shared/infrastructure/tenant-tx.adapter';
import { tenancyApi } from '../application/tenancy-api';
import { DrizzleTenantRepository } from './tenant.repository.drizzle';

// The tenant row under RLS, against the real database as erp_app: a tenant transaction sees,
// locks and changes only its own tenant.

const pool = new Pool({ connectionString: urls.app, max: 2 });
const tenantTx = new TenantTxAdapter(new TenantConnectionProvider(pool));
const repo = new DrizzleTenantRepository();
const tenancyAdapter = tenancyApi(repo); // TENANCY_API, as commerce sees it

const envelope = (over: Partial<ErpContext>): ErpContext => ({
  v: 1, requestId: randomUUID(), issuedAt: 0, expiresAt: 1, subject: { userId: 'u', username: 'u' }, ...over,
});
const staff = envelope({ platform: { roles: ['super-admin'] } });
const as = (tenantId: string) =>
  envelope({ tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {} } });
const inTenant = <T>(t: string, fn: (tx: TxHandle) => Promise<T>) => tenantTx.run(as(t), fn);

const [a, b] = [randomUUID(), randomUUID()];

beforeAll(async () => {
  for (const t of [a, b]) await tenantTx.runForNewTenant(staff, t, (tx) => repo.insert(tx, t, `T-${t}`));
});

afterAll(async () => {
  const m = await connect(urls.migrator);
  for (const t of [a, b]) {
    await asTenant(m, t, async () => {
      await m.query('DELETE FROM platform.tenant_user');
      await m.query('DELETE FROM platform.tenant WHERE id = $1', [t]);
    });
  }
  await m.end();
  await pool.end();
});

describe('tenant repository under RLS', () => {
  it('reads its own tenant, which starts active and shared', async () => {
    expect(await inTenant(a, (tx) => repo.get(tx))).toMatchObject({ id: a, name: `T-${a}`, status: 'active', isolationMode: 'shared' });
    expect(await inTenant(a, (tx) => repo.lockStatus(tx))).toBe('active');
  });

  it('cross-tenant read attempt: tenant B sees only its own row, never A', async () => {
    expect((await inTenant(b, (tx) => repo.get(tx)))!.id).toBe(b);
    expect(await inTenant(b, (tx) => tenancyAdapter.state(tx))).toEqual({ status: 'active', isolationMode: 'shared' }); // B's own row only
    // A transaction for a tenant that does not exist sees nothing at all.
    expect(await tenantTx.runForNewTenant(staff, randomUUID(), (tx) => repo.get(tx))).toBeUndefined();
    expect(await tenantTx.runForNewTenant(staff, randomUUID(), (tx) => repo.state(tx))).toBeNull();
  });

  it('cross-tenant write attempt: B changes its own status only, and cannot insert a row for A', async () => {
    expect((await inTenant(b, (tx) => repo.setStatus(tx, 'suspended'))).id).toBe(b);
    expect((await inTenant(a, (tx) => repo.get(tx)))!.status).toBe('active');
    await expect(inTenant(b, (tx) => repo.insert(tx, randomUUID(), 'X'))).rejects.toMatchObject({ code: '42501' }); // RLS WITH CHECK
  });
});

describe('tenant users under RLS', () => {
  it('cross-tenant attempt: B neither sees nor changes A\'s user, and a duplicate email writes nothing', async () => {
    const id = randomUUID();
    const ada = { id, email: `ada-${id}@a.test`, firstName: 'Ada', lastName: 'L' };
    expect(await inTenant(a, (tx) => repo.insertUser(tx, ada))).toBe(true);
    expect(await inTenant(a, (tx) => repo.insertUser(tx, { ...ada, id: randomUUID() }))).toBe(false); // same email
    expect(await inTenant(a, (tx) => repo.users(tx))).toMatchObject([{ id, status: 'active' }]);

    expect(await inTenant(b, (tx) => repo.users(tx))).toEqual([]);
    expect(await inTenant(b, (tx) => repo.user(tx, id))).toBeUndefined();
    expect(await inTenant(b, (tx) => repo.setUserStatus(tx, id, 'disabled'))).toBeUndefined();
    expect((await inTenant(a, (tx) => repo.user(tx, id)))!.status).toBe('active');
  });
});
