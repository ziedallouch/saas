import { randomUUID } from 'node:crypto';
import { entitlementKey } from '@erp/contracts';
import { connect, urls } from '@erp/testing';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, platform, REDIS_URL, startApp } from './e2e-harness';
import { createRedis, EntitlementCache } from './shared/infrastructure/entitlement-cache';

startApp();

// Every change that alters a tenant's cached entitlement deletes the gateway's key at once;
// the 45s TTL is only the safety net.

let db: Client;
let redis: ReturnType<typeof createRedis>;
const s = randomUUID().slice(0, 8);
const feature = `m${s}.employee`;

beforeAll(async () => {
  db = await connect(urls.app);
  const m = (await db.query('INSERT INTO platform.module (code, name) VALUES ($1, $1) RETURNING id', [`m${s}`])).rows[0].id;
  await db.query('INSERT INTO platform.feature (module_id, code, name) VALUES ($1, $2, $2)', [m, feature]);
  redis = createRedis(REDIS_URL);
  await new Promise((ok) => redis.once('ready', ok));
});
afterAll(async () => { await db?.end(); redis?.disconnect(); });

let n = 0;
async function published(price: string) {
  const pack = (await call('POST', '/admin/packs', platform(['product-admin']), { code: `p${s}_${n++}`, name: 'P', billingCycle: 'monthly' })).body;
  const v = pack.versions[0].id;
  await call('PUT', `/admin/pack-versions/${v}/features`, platform(['product-admin']), { features: [feature] });
  await call('PUT', `/admin/pack-versions/${v}/price`, platform(['pricing-admin']), { price, currency: 'EUR' });
  await call('POST', `/admin/pack-versions/${v}/publish`, platform(['product-admin']));
  return v as string;
}

async function newTenant() {
  return (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'T' })).body.id as string;
}
const cache = (t: string) => redis.set(entitlementKey(t), 'stale');
const cached = (t: string) => redis.exists(entitlementKey(t));

describe('entitlement cache bust', () => {
  it('on subscribe and on every pack change', async () => {
    const [basic, growth] = [await published('30.00'), await published('60.00')];
    const t = await newTenant();
    const sub = (method: string, v: string) => call(method, `/admin/tenants/${t}/subscription`, platform(['super-admin'], t), { packVersionId: v });

    await cache(t);
    expect((await sub('POST', basic)).status).toBe(201);
    expect(await cached(t)).toBe(0);

    await cache(t);
    expect((await sub('PUT', growth)).status).toBe(200);
    expect(await cached(t)).toBe(0);
  });

  it('on a tenant status change, and not when the change is refused', async () => {
    const t = await newTenant();
    const status = (to: string) => call('PUT', `/admin/tenants/${t}/status`, platform(['super-admin'], t), { status: to });

    await cache(t);
    expect((await status('soft_deleted')).status).toBe(409); // refused: nothing changed
    expect(await cached(t)).toBe(1);
    expect((await status('suspended')).status).toBe(200);
    expect(await cached(t)).toBe(0);
  });

  it('with Redis down, the bust logs instead of failing a change that has already committed', async () => {
    const down = createRedis('redis://127.0.0.1:1');
    down.on('error', () => {});
    try {
      const ctx = platform(['super-admin'], randomUUID());
      await expect(new EntitlementCache(down).bust(ctx)).resolves.toBeUndefined();
    } finally {
      down.disconnect();
    }
  });
});
