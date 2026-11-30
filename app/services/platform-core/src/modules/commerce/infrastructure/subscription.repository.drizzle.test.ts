import { randomUUID } from 'node:crypto';
import type { ErpContext, TxHandle } from '@erp/contracts';
import { TenantConnectionProvider } from '@erp/nest-platform';
import { asTenant, connect, urls } from '@erp/testing';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantTxAdapter } from '../../../shared/infrastructure/tenant-tx.adapter';
import { DrizzleSubscriptionRepository } from './subscription.repository.drizzle';
import { tenancyAdapter } from './tenancy.adapter';

// Subscriptions under RLS, against the real database as erp_app: one tenant never sees, locks or
// writes another tenant's subscription.

const pool = new Pool({ connectionString: urls.app, max: 2 });
const tenantTx = new TenantTxAdapter(new TenantConnectionProvider(pool));
const repo = new DrizzleSubscriptionRepository();
const S = `m${randomUUID().slice(0, 8)}`;

const envelope = (over: Partial<ErpContext>): ErpContext => ({
  v: 1, requestId: randomUUID(), issuedAt: 0, expiresAt: 1, subject: { userId: 'u', username: 'u' }, ...over,
});
const staff = envelope({ platform: { roles: ['super-admin'] } });
const as = (tenantId: string) =>
  envelope({ tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {} } });
const inTenant = <T>(t: string, fn: (tx: TxHandle) => Promise<T>) => tenantTx.run(as(t), fn);

const [a, b] = [randomUUID(), randomUUID()];
let versionId: string;
let featureId: string;
let subA: string;

beforeAll(async () => {
  const m = await connect(urls.migrator);
  const mod = (await m.query('INSERT INTO platform.module (code, name) VALUES ($1, $1) RETURNING id', [S])).rows[0].id;
  featureId = (await m.query('INSERT INTO platform.feature (module_id, code, name) VALUES ($1, $2, $2) RETURNING id', [mod, `${S}.employee`])).rows[0].id;
  const packId = (await m.query('INSERT INTO platform.pack (code, name) VALUES ($1, $1) RETURNING id', [S])).rows[0].id;
  versionId = (await m.query(
    "INSERT INTO platform.pack_version (pack_id, version, price, currency, billing_cycle) VALUES ($1, 1, '9.00', 'EUR', 'monthly') RETURNING id", [packId],
  )).rows[0].id;
  await m.query('INSERT INTO platform.pack_feature VALUES ($1, $2)', [versionId, featureId]);
  await m.query('UPDATE platform.pack_version SET published_at = now() WHERE id = $1', [versionId]);
  await m.end();
  for (const t of [a, b]) {
    await tenantTx.runForNewTenant(staff, t, async (tx) => {
      await (tx as unknown as PoolClient).query('INSERT INTO platform.tenant (id, name) VALUES ($1, $2)', [t, 'T']);
    });
  }
  subA = (await inTenant(a, (tx) => repo.insert(tx, versionId, '1 month')))!;
});

afterAll(async () => {
  const m = await connect(urls.migrator);
  for (const t of [a, b]) {
    await asTenant(m, t, async () => {
      for (const table of ['subscription_change', 'subscription']) await m.query(`DELETE FROM platform.${table} WHERE tenant_id = $1`, [t]);
      await m.query('DELETE FROM platform.tenant WHERE id = $1', [t]);
    });
  }
  await m.end();
  await pool.end();
});

describe('subscription repository under RLS', () => {
  it('reads its own tenant: price a decimal string, period from the interval, features by id', async () => {
    const s = await inTenant(a, (tx) => repo.current(tx));
    expect(s).toMatchObject({ id: subA, status: 'active', pack: { code: S, version: 1, versionId, price: '9.00', currency: 'EUR', billingCycle: 'monthly' } });
    expect(s!.currentPeriodEnd.getTime()).toBeGreaterThan(s!.currentPeriodStart.getTime());
    expect(await inTenant(a, (tx) => repo.entitled(tx))).toEqual({ packVersion: versionId, featureIds: [featureId] });
    expect(await inTenant(a, (tx) => repo.insert(tx, versionId, '1 month'))).toBeNull(); // one subscription per tenant
  });

  it('cross-tenant read attempt: tenant B sees, locks and is entitled to nothing of A', async () => {
    expect(await inTenant(b, (tx) => repo.current(tx))).toBeUndefined();
    expect(await inTenant(b, (tx) => repo.lockCurrent(tx))).toBeUndefined();
    expect(await inTenant(b, (tx) => repo.entitled(tx))).toBeUndefined();
    expect(await inTenant(b, (tx) => tenancyAdapter.state(tx))).toEqual({ status: 'active', isolationMode: 'shared' }); // B's own row only
  });

  it('cross-tenant write attempt: B cannot move or record against A\'s subscription', async () => {
    await inTenant(b, (tx) => repo.setPackVersion(tx, subA, randomUUID())); // RLS: matches no row
    expect((await inTenant(a, (tx) => repo.current(tx)))!.pack.versionId).toBe(versionId);
    await expect(inTenant(b, (tx) => repo.record(tx, { subscriptionId: subA, from: null, to: versionId, proration: '0.00', currency: 'EUR', actorId: 'u' })))
      .rejects.toMatchObject({ code: '23503' }); // (B, A's subscription) does not exist
  });
});
