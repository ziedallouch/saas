import { randomUUID } from 'node:crypto';
import type { PlatformRole } from '@erp/contracts';
import { connect, urls } from '@erp/testing';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, platform, startApp, tenant } from '../e2e-harness';

startApp();

let db: Client;
const s = randomUUID().slice(0, 8);
const [employee, leave, old] = [`m${s}.employee`, `m${s}.leave`, `m${s}.old`];
const [payroll, later] = [`m${s}.payroll`, `m${s}.later`]; // payroll requires employee
const ids: Record<string, string> = {};

beforeAll(async () => {
  db = await connect(urls.app);
  const m = (await db.query('INSERT INTO platform.module (code, name) VALUES ($1, $1) RETURNING id', [`m${s}`])).rows[0].id;
  for (const [code, status] of [[employee, 'active'], [leave, 'active'], [old, 'deprecated'], [payroll, 'active'], [later, 'active']]) {
    ids[code] = (await db.query(
      'INSERT INTO platform.feature (module_id, code, name, status) VALUES ($1, $2, $2, $3) RETURNING id', [m, code, status],
    )).rows[0].id;
  }
  await db.query('INSERT INTO platform.feature_prerequisite VALUES ($1, $2)', [ids[payroll], ids[employee]]);
});
afterAll(async () => { await db?.end(); });

const as = (role: PlatformRole) => platform([role]);
let n = 0;
async function newPack() {
  const r = await call('POST', '/admin/packs', as('product-admin'), { code: `p${s}_${n++}`, name: 'Growth', billingCycle: 'monthly' });
  expect(r.status).toBe(201);
  return r.body;
}

describe('pack service', () => {
  it('draft → compose → price → publish, then frozen; a new draft copies the last version', async () => {
    const pack = await newPack();
    const v1 = pack.versions[0];
    expect(v1).toMatchObject({ version: 1, price: null, publishedAt: null, features: [] });

    const features = (role: PlatformRole, id = v1.id) => call('PUT', `/admin/pack-versions/${id}/features`, as(role), { features: [leave, employee] });
    const price = (role: PlatformRole, id = v1.id) => call('PUT', `/admin/pack-versions/${id}/price`, as(role), { price: '49.90', currency: 'EUR' });
    const publish = (id = v1.id) => call('POST', `/admin/pack-versions/${id}/publish`, as('product-admin'));

    // Composition and price are separate decisions, held by separate roles (§11b).
    expect((await features('pricing-admin')).status).toBe(403);
    expect((await price('product-admin')).status).toBe(403);

    expect((await features('product-admin')).body.versions[0].features).toEqual([employee, leave]);
    expect((await publish()).status).toBe(409); // no price yet
    expect((await price('pricing-admin')).body.versions[0]).toMatchObject({ price: '49.90', currency: 'EUR' });
    expect((await publish()).body.versions[0].publishedAt).toEqual(expect.any(String));

    expect((await price('pricing-admin')).status).toBe(409);
    expect((await features('product-admin')).status).toBe(409);

    const draft = await call('POST', `/admin/packs/${pack.id}/versions`, as('product-admin'));
    expect(draft.body.versions[1]).toMatchObject({ version: 2, price: '49.90', publishedAt: null, features: [employee, leave] });
    expect((await call('POST', `/admin/packs/${pack.id}/versions`, as('product-admin'))).status).toBe(409); // one draft at a time
  });

  it('refuses unknown or deprecated features, an empty composition, bad input and duplicate codes', async () => {
    const pack = await newPack();
    const v = pack.versions[0].id;
    const r = await call('PUT', `/admin/pack-versions/${v}/features`, as('product-admin'), { features: [employee, old, `m${s}.nope`] });
    expect(r).toMatchObject({ status: 400, body: { error: { message: `unknown or deprecated features: ${old}, m${s}.nope` } } });
    await call('PUT', `/admin/pack-versions/${v}/price`, as('pricing-admin'), { price: '10', currency: 'EUR' });
    expect((await call('POST', `/admin/pack-versions/${v}/publish`, as('product-admin'))).status).toBe(409);

    expect((await call('PUT', `/admin/pack-versions/${v}/price`, as('pricing-admin'), { price: 10, currency: 'EUR' })).status).toBe(400);
    expect((await call('PUT', '/admin/pack-versions/not-a-uuid/price', as('pricing-admin'), { price: '1', currency: 'EUR' })).status).toBe(400);
    expect((await call('POST', `/admin/pack-versions/${randomUUID()}/publish`, as('product-admin'))).status).toBe(404);
    expect((await call('POST', '/admin/packs', as('product-admin'), { code: pack.code, name: 'X', billingCycle: 'monthly' })).status).toBe(409);
  });

  it('records every change in the audit with actor, before and after', async () => {
    const pack = await newPack();
    const v = pack.versions[0].id;
    await call('PUT', `/admin/pack-versions/${v}/features`, as('product-admin'), { features: [employee] });
    await call('PUT', `/admin/pack-versions/${v}/features`, as('pricing-admin'), { features: [leave] }); // refused: no row
    const { rows } = await db.query(
      'SELECT actor_id, action, pack_version_id, before, after, tenants_affected FROM platform.pack_change_audit WHERE pack_id = $1 ORDER BY at',
      [pack.id],
    );
    expect(rows.map((r) => r.action)).toEqual(['create', 'set_features']);
    expect(rows[0]).toMatchObject({ actor_id: 'staff-1', pack_version_id: v, before: null, tenants_affected: 0 });
    expect(rows[1].before.versions[0].features).toEqual([]);
    expect(rows[1].after.versions[0].features).toEqual([employee]);
  });

  it('rejects a composition missing a prerequisite when it is built, not when a client subscribes', async () => {
    const v = (await newPack()).versions[0].id;
    const r = await call('PUT', `/admin/pack-versions/${v}/features`, as('product-admin'), { features: [payroll] });
    expect(r).toMatchObject({ status: 400, body: { error: { message: `missing prerequisites: ${payroll} requires ${employee}` } } });
    expect((await call('PUT', `/admin/pack-versions/${v}/features`, as('product-admin'), { features: [payroll, employee] })).status).toBe(200);
  });

  it('checks again at publish: a prerequisite or deprecation that arrived after composing blocks it', async () => {
    const v = (await newPack()).versions[0].id;
    await call('PUT', `/admin/pack-versions/${v}/features`, as('product-admin'), { features: [later] });
    await call('PUT', `/admin/pack-versions/${v}/price`, as('pricing-admin'), { price: '10.00', currency: 'EUR' });
    const publish = () => call('POST', `/admin/pack-versions/${v}/publish`, as('product-admin'));

    await db.query('INSERT INTO platform.feature_prerequisite VALUES ($1, $2)', [ids[later], ids[employee]]); // a manifest added it
    expect((await publish()).body.error.message).toBe(`missing prerequisites: ${later} requires ${employee}`);
    await db.query('DELETE FROM platform.feature_prerequisite WHERE feature_id = $1', [ids[later]]);

    await db.query("UPDATE platform.feature SET status = 'deprecated' WHERE id = $1", [ids[later]]); // a manifest dropped it
    expect((await publish()).body.error.message).toBe(`deprecated features cannot be sold: ${later}`);
  });

  it('removing a feature the pack sells today needs super-admin; adding does not', async () => {
    const pack = await newPack();
    const v1 = pack.versions[0].id;
    await call('PUT', `/admin/pack-versions/${v1}/features`, as('product-admin'), { features: [employee] });
    await call('PUT', `/admin/pack-versions/${v1}/price`, as('pricing-admin'), { price: '10.00', currency: 'EUR' });
    await call('POST', `/admin/pack-versions/${v1}/publish`, as('product-admin'));
    const v2 = (await call('POST', `/admin/packs/${pack.id}/versions`, as('product-admin'))).body.versions[1].id;
    const set = (role: PlatformRole, features: string[]) => call('PUT', `/admin/pack-versions/${v2}/features`, as(role), { features });

    expect((await set('product-admin', [employee, leave])).status).toBe(200); // adding
    expect(await set('product-admin', [leave])).toMatchObject({
      status: 403, body: { error: { code: 'PERMISSION_DENIED', message: `removing ${employee} from the pack requires super-admin` } },
    });
    expect((await set('super-admin', [leave])).status).toBe(200);
  });

  it('keeps price a decimal string and features ordered', async () => {
    const pack = await newPack();
    const code = pack.code;
    await call('PUT', `/admin/pack-versions/${pack.versions[0].id}/features`, as('product-admin'), { features: [leave, employee] });
    await call('PUT', `/admin/pack-versions/${pack.versions[0].id}/price`, as('pricing-admin'), { price: '9.00', currency: 'EUR' });
    const p = (await call('GET', '/admin/packs', platform(['support']))).body.find((x: any) => x.code === code);
    expect(typeof p.versions[0].price).toBe('string');
    expect(p.versions[0].features).toEqual([...p.versions[0].features].sort());
  });

  it('is for platform users only', async () => {
    expect((await call('GET', '/admin/packs', tenant(randomUUID()))).status).toBe(403);
    expect((await call('GET', '/admin/packs', as('support'))).status).toBe(200);
  });
});
