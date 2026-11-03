import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, urls } from './index';

// Catalog rules (migration platform/0003), checked as erp_app — the role the services use.
// Each test runs in a transaction that is rolled back, so nothing is left behind.

let app: Client;
beforeAll(async () => { app = await connect(urls.app); });
afterAll(async () => { await app?.end(); });

async function rolledBack(fn: (ids: { feature: string; draft: string; published: string }) => Promise<unknown>) {
  await app.query('BEGIN');
  try {
    const s = randomUUID().slice(0, 8);
    const mod = (await app.query(`INSERT INTO platform.module (code, name) VALUES ('m${s}', 'M') RETURNING id`)).rows[0].id;
    const feature = (await app.query(
      `INSERT INTO platform.feature (module_id, code, name) VALUES ($1, 'm${s}.f', 'F') RETURNING id`, [mod],
    )).rows[0].id;
    const pack = (await app.query(`INSERT INTO platform.pack (code, name) VALUES ('p${s}', 'P') RETURNING id`)).rows[0].id;
    const version = (n: number, published: boolean) => app.query(
      `INSERT INTO platform.pack_version (pack_id, version, price, currency, billing_cycle, published_at)
       VALUES ($1, $2, 10, 'EUR', 'monthly', $3) RETURNING id`, [pack, n, published ? new Date() : null],
    ).then((r) => r.rows[0].id);
    const draft = await version(2, false);
    const published = await version(1, false);
    await app.query('INSERT INTO platform.pack_feature VALUES ($1, $2)', [published, feature]);
    await app.query('UPDATE platform.pack_version SET published_at = now() WHERE id = $1', [published]);
    return await fn({ feature, draft, published });
  } finally {
    await app.query('ROLLBACK');
  }
}

// Inside a transaction a failed statement aborts the rest, so each check uses a savepoint.
async function fails(sql: string, params: unknown[]) {
  await app.query('SAVEPOINT s');
  try {
    await app.query(sql, params);
    return null;
  } catch (e) {
    return (e as { code: string }).code;
  } finally {
    await app.query('ROLLBACK TO SAVEPOINT s');
  }
}

describe('catalog', () => {
  it('a draft version can be composed and published', () =>
    rolledBack(async ({ feature, draft }) => {
      expect(await fails('INSERT INTO platform.pack_feature VALUES ($1, $2)', [draft, feature])).toBeNull();
    }));

  it('a published version cannot change price or composition', () =>
    rolledBack(async ({ feature, draft, published }) => {
      expect(await fails('UPDATE platform.pack_version SET price = 1 WHERE id = $1', [published])).toBe('P0001');
      expect(await fails('DELETE FROM platform.pack_version WHERE id = $1', [published])).toBe('P0001');
      expect(await fails('DELETE FROM platform.pack_feature WHERE pack_version_id = $1', [published])).toBe('P0001');
      expect(await fails('INSERT INTO platform.pack_feature VALUES ($1, $2)', [published, feature])).toBe('P0001');
      await app.query('INSERT INTO platform.pack_feature VALUES ($1, $2)', [draft, feature]);
      expect(await fails('UPDATE platform.pack_feature SET pack_version_id = $1 WHERE pack_version_id = $2', [published, draft]))
        .toBe('P0001');
    }));

  it('features are never hard-deleted, only deprecated', () =>
    rolledBack(async ({ feature }) => {
      expect(await fails('DELETE FROM platform.feature WHERE id = $1', [feature])).toBe('42501');
      expect(await fails("UPDATE platform.feature SET status = 'deprecated' WHERE id = $1", [feature])).toBeNull();
    }));

  it('the pack change audit is append-only', () =>
    rolledBack(async ({ published }) => {
      const pack = (await app.query('SELECT pack_id FROM platform.pack_version WHERE id = $1', [published])).rows[0].pack_id;
      expect(await fails(
        "INSERT INTO platform.pack_change_audit (actor_id, pack_id, action, tenants_affected) VALUES ('u', $1, 'publish', 0)", [pack],
      )).toBeNull();
      expect(await fails('UPDATE platform.pack_change_audit SET tenants_affected = 1', [])).toBe('42501');
      expect(await fails('DELETE FROM platform.pack_change_audit', [])).toBe('42501');
    }));

  it('a feature cannot require itself', () =>
    rolledBack(async ({ feature }) => {
      expect(await fails('INSERT INTO platform.feature_prerequisite VALUES ($1, $1)', [feature])).toBe('23514');
    }));
});
