import { randomUUID } from 'node:crypto';
import { connect, urls } from '@erp/testing';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, platform, startApp, tenant } from '../e2e-harness';

startApp();

// Seeded as erp_app with unique codes; the manifest migration that will register
// features for real does not exist yet.
let db: Client;
const s = randomUUID().slice(0, 8);
const [mod, employee, payroll, leave, old] = [`m${s}`, `m${s}.employee`, `m${s}.payroll`, `m${s}.leave`, `m${s}.old`];

beforeAll(async () => {
  db = await connect(urls.app);
  const m = (await db.query('INSERT INTO platform.module (code, name) VALUES ($1, $2) RETURNING id', [mod, 'HR'])).rows[0].id;
  const f: Record<string, string> = {};
  for (const [code, status] of [[employee, 'active'], [payroll, 'active'], [leave, 'active'], [old, 'deprecated']]) {
    f[code] = (await db.query(
      'INSERT INTO platform.feature (module_id, code, name, status) VALUES ($1, $2, $3, $4) RETURNING id', [m, code, code, status],
    )).rows[0].id;
  }
  await db.query('INSERT INTO platform.feature_prerequisite VALUES ($1, $2)', [f[payroll], f[employee]]);
  const pack = (await db.query('INSERT INTO platform.pack (code, name) VALUES ($1, $2) RETURNING id', [`p${s}`, 'P'])).rows[0].id;
  const version = (n: number) => db.query(
    `INSERT INTO platform.pack_version (pack_id, version, price, currency, billing_cycle) VALUES ($1, $2, 10, 'EUR', 'monthly') RETURNING id`,
    [pack, n],
  ).then((r) => r.rows[0].id);
  const [published, draft] = [await version(1), await version(2)];
  await db.query('INSERT INTO platform.pack_feature VALUES ($1, $2), ($1, $3)', [published, f[employee], f[payroll]]);
  await db.query('UPDATE platform.pack_version SET published_at = now() WHERE id = $1', [published]);
  await db.query('INSERT INTO platform.pack_feature VALUES ($1, $2)', [draft, f[leave]]);
});
afterAll(async () => { await db?.end(); });

describe('catalog service', () => {
  it('lists modules with their features, status and prerequisites to a tenant user', async () => {
    const r = await call('GET', '/catalog', tenant(randomUUID()));
    expect(r.status).toBe(200);
    expect(r.body.find((m: { code: string }) => m.code === mod)).toEqual({
      code: mod, name: 'HR', features: [
        { code: employee, name: employee, status: 'active', requires: [] },
        { code: leave, name: leave, status: 'active', requires: [] },
        { code: old, name: old, status: 'deprecated', requires: [] },
        { code: payroll, name: payroll, status: 'active', requires: [employee] },
      ],
    });
  });

  it('flags active features in no published pack — a draft does not count, deprecated is not flagged', async () => {
    const r = await call('GET', '/admin/catalog/unassigned-features', platform(['product-admin']));
    const ours = r.body.filter((f: { code: string }) => f.code.startsWith(mod));
    expect(ours).toEqual([{ code: leave, name: leave }]);
  });

  it('the unassigned list is for platform users only', async () => {
    const r = await call('GET', '/admin/catalog/unassigned-features', tenant(randomUUID()));
    expect(r).toMatchObject({ status: 403, body: { error: { code: 'PERMISSION_DENIED' } } });
  });
});
