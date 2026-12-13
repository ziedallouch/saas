import { randomUUID } from 'node:crypto';
import type { PlatformRole } from '@erp/contracts';
import { connect, urls } from '@erp/testing';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, platform, startApp, tenant } from '../e2e-harness';

startApp();

let db: Client;
const s = randomUUID().slice(0, 8);
const feature = `m${s}.employee`;

beforeAll(async () => {
  db = await connect(urls.app);
  const m = (await db.query('INSERT INTO platform.module (code, name) VALUES ($1, $1) RETURNING id', [`m${s}`])).rows[0].id;
  await db.query('INSERT INTO platform.feature (module_id, code, name) VALUES ($1, $2, $2)', [m, feature]);
});
afterAll(async () => { await db?.end(); });

let n = 0;
/** A pack with one published version, built through the Pack API. Returns that version's id. */
async function published(price: string, billingCycle = 'monthly', currency = 'EUR', packId?: string) {
  const pack = packId
    ? (await call('POST', `/admin/packs/${packId}/versions`, platform(['product-admin']))).body
    : (await call('POST', '/admin/packs', platform(['product-admin']), { code: `p${s}_${n++}`, name: 'P', billingCycle })).body;
  const v = pack.versions.at(-1).id;
  await call('PUT', `/admin/pack-versions/${v}/features`, platform(['product-admin']), { features: [feature] });
  await call('PUT', `/admin/pack-versions/${v}/price`, platform(['pricing-admin']), { price, currency });
  expect((await call('POST', `/admin/pack-versions/${v}/publish`, platform(['product-admin']))).status).toBe(200);
  return { packId: pack.id as string, versionId: v as string };
}

async function newTenant(name = 'T') {
  return (await call('POST', '/admin/tenants', platform(['super-admin']), { name })).body.id as string;
}
const sub = (method: string, t: string, packVersionId: string, roles: PlatformRole[] = ['super-admin']) =>
  call(method, `/admin/tenants/${t}/subscription`, platform(roles, t), { packVersionId });

describe('subscription service', () => {
  it('subscribes a tenant once; the tenant sees its own subscription, not another tenant\'s', async () => {
    const basic = await published('30.00');
    const [a, b] = [await newTenant(), await newTenant()];
    expect((await sub('POST', a, basic.versionId, ['support-write'])).status).toBe(403);
    const r = await sub('POST', a, basic.versionId);
    expect(r.status).toBe(201);
    expect(r.body.pack).toMatchObject({ versionId: basic.versionId, price: '30.00', billingCycle: 'monthly' });
    expect((await sub('POST', a, basic.versionId)).status).toBe(409);

    expect((await call('GET', '/subscription', tenant(a))).body.id).toBe(r.body.id);
    expect((await call('GET', '/subscription', tenant(b))).status).toBe(404);
  });

  it('upgrades and downgrades at once, prorated for the rest of the period, and records each change', async () => {
    const [basic, growth] = [await published('30.00'), await published('60.00')];
    const t = await newTenant();
    await sub('POST', t, basic.versionId);
    // 10 of 30 days used: the difference is owed for the remaining 20.
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [t]);
    await db.query("UPDATE platform.subscription SET current_period_start = now() - interval '10 days', current_period_end = now() + interval '20 days'");
    await db.query('COMMIT');

    const up = await sub('PUT', t, growth.versionId);
    expect(up.body).toMatchObject({ proration: '20.00', pack: { versionId: growth.versionId } });
    expect((await sub('PUT', t, basic.versionId)).body.proration).toBe('-20.00');
    expect((await sub('PUT', t, basic.versionId)).status).toBe(409); // already on it

    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [t]);
    const { rows } = await db.query('SELECT proration::text, actor_id FROM platform.subscription_change ORDER BY at');
    await db.query('COMMIT');
    expect(rows).toEqual([
      { proration: '0.00', actor_id: 'staff-1' }, { proration: '20.00', actor_id: 'staff-1' }, { proration: '-20.00', actor_id: 'staff-1' },
    ]);
  });

  it('resolves the entitlement the gateway caches: the subscribed features, from the database', async () => {
    const pack = await published('30.00');
    const t = await newTenant();
    expect((await call('GET', '/entitlement', tenant(t))).body)
      .toEqual({ features: [], status: 'active', isolationMode: 'shared', packVersion: null });
    await sub('POST', t, pack.versionId);
    expect((await call('GET', '/entitlement', tenant(t))).body)
      .toEqual({ features: [feature], status: 'active', isolationMode: 'shared', packVersion: pack.versionId });
    expect((await call('GET', '/entitlement', tenant(randomUUID()))).status).toBe(404);
  });

  it('sells only the latest published version, in the same currency and cycle, to an active tenant', async () => {
    const v1 = await published('30.00');
    const v2 = await published('35.00', 'monthly', 'EUR', v1.packId);
    const t = await newTenant();
    expect((await sub('POST', t, v1.versionId)).status).toBe(409); // superseded by v2
    await sub('POST', t, v2.versionId);
    expect((await sub('PUT', t, (await published('300.00', 'yearly')).versionId)).status).toBe(409);
    expect((await sub('PUT', t, (await published('30.00', 'monthly', 'USD')).versionId)).status).toBe(409);

    const other = await published('40.00');
    await call('PUT', `/admin/tenants/${t}/status`, platform(['super-admin'], t), { status: 'suspended' });
    expect((await sub('PUT', t, other.versionId)).body).toMatchObject({ error: { message: 'tenant is suspended' } });
  });

  it('counts subscribers per version and moves the active ones to the latest version, each prorated', async () => {
    const v1 = await published('30.00');
    const [a, b, c] = [await newTenant('A'), await newTenant('B'), await newTenant('C')];
    for (const x of [a, b, c]) await sub('POST', x, v1.versionId);
    await call('PUT', `/admin/tenants/${c}/status`, platform(['super-admin'], c), { status: 'suspended' });
    const v2 = await published('35.00', 'monthly', 'EUR', v1.packId);
    const counts = () => call('GET', `/admin/packs/${v1.packId}/subscribers`, platform(['support']));
    expect((await counts()).body).toEqual([{ versionId: v1.versionId, version: 1, tenants: 3 }]);

    const move = (v: string, roles: PlatformRole[] = ['super-admin']) => call('POST', `/admin/pack-versions/${v}/move-subscribers`, platform(roles));
    expect((await move(v2.versionId, ['product-admin'])).status).toBe(403);
    expect((await move(v1.versionId)).status).toBe(409); // not the latest published
    expect((await move(v2.versionId)).body).toEqual({ moved: 2, skipped: [{ name: 'C', status: 'suspended' }], failed: [] });

    expect((await counts()).body).toEqual([{ versionId: v1.versionId, version: 1, tenants: 1 }, { versionId: v2.versionId, version: 2, tenants: 2 }]);
    expect((await call('GET', '/entitlement', tenant(a))).body.packVersion).toBe(v2.versionId);
    expect((await move(v2.versionId)).body).toEqual({ moved: 0, skipped: [{ name: 'C', status: 'suspended' }], failed: [] });
  });
});
