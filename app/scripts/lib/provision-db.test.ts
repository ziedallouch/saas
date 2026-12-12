import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connect, dropDatabase, lockDedicatedDbs, urls } from '../../packages/testing/src/index';
import { databaseUrl, dbNameFor } from '../../packages/nest-platform/src/tenant-location';
import { CATALOG_TABLES, provisionTenantDb } from './provision-db';

let id: string;
let db: string;
let shared: Awaited<ReturnType<typeof connect>>;

const asCentral = async <T>(fn: () => Promise<T>): Promise<T> => {
  await shared.query('BEGIN');
  try {
    await shared.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
    const out = await fn();
    await shared.query('COMMIT');
    return out;
  } catch (e) { await shared.query('ROLLBACK'); throw e; }
};
const status = () => asCentral(async () => (await shared.query('SELECT status FROM platform.tenant WHERE id = $1', [id])).rows[0].status);
const inTenantDb = async (q: string) => {
  const c = await connect(databaseUrl(urls.migrator, db));
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
    const r = (await c.query(q)).rows[0].n;
    await c.query('COMMIT');
    return Number(r);
  } finally { await c.end(); }
};

// Row count of every catalog table, plus how many pack versions are published.
const catalogCounts = async (c: Awaited<ReturnType<typeof connect>>) => {
  const out: Record<string, number> = {};
  for (const t of [...CATALOG_TABLES, 'platform.pack_version WHERE published_at IS NOT NULL']) {
    out[t] = Number((await c.query(`SELECT count(*) AS n FROM ${t}`)).rows[0].n);
  }
  return out;
};
const targetCatalogCounts = async () => {
  const c = await connect(databaseUrl(urls.migrator, db));
  try { return await catalogCounts(c); } finally { await c.end(); }
};
// Other test files add catalog rows concurrently, so compare with counts taken before provisioning:
// the copy must hold at least those (a publish UPDATE matching 0 rows leaves the published count at 0).
const expectCopied = async (before: Record<string, number>) => {
  const after = await targetCatalogCounts();
  for (const [t, n] of Object.entries(before)) {
    expect(n, t).toBeGreaterThan(0);
    expect(after[t], t).toBeGreaterThanOrEqual(n);
  }
};
const changedAt = () => asCentral(async () => (await shared.query('SELECT status_changed_at AS t FROM platform.tenant WHERE id = $1', [id])).rows[0].t as Date);

let unlockDbs: () => Promise<void>;
beforeAll(async () => { unlockDbs = await lockDedicatedDbs(); }, 300_000); // waits for the other dedicated-database files
afterAll(async () => { await unlockDbs(); });

beforeEach(async () => {
  id = randomUUID();
  db = dbNameFor(id);
  shared = await connect(urls.migrator);
  await asCentral(() => shared.query(
    "INSERT INTO platform.tenant (id, name, isolation_mode, status, db_server, db_name) VALUES ($1, 'prov test', 'dedicated', 'provisioning', 'main', $2)", [id, db]));
});

afterEach(async () => {
  await dropDatabase(shared, db);
  await asCentral(() => shared.query('DELETE FROM platform.tenant WHERE id = $1', [id]));
  await shared.end();
});

describe('provisionTenantDb', () => {
  it('provisions a pending tenant', async () => {
    const before = await catalogCounts(shared);
    const created = await changedAt();
    await provisionTenantDb(urls.migrator, id);
    expect((await shared.query('SELECT 1 FROM pg_database WHERE datname = $1', [db])).rowCount).toBe(1);
    expect(await status()).toBe('active');
    expect((await changedAt()).getTime()).toBeGreaterThan(created.getTime());
    expect(await inTenantDb('SELECT count(*) AS n FROM platform.tenant')).toBe(1);
    const templates = Number((await shared.query('SELECT count(*) AS n FROM platform.system_role')).rows[0].n);
    expect(await inTenantDb('SELECT count(*) AS n FROM platform.role WHERE is_system')).toBe(templates);
    await expectCopied(before);
    // erp_app can connect, and with no tenant context sees no tenant row (FORCE RLS).
    const app = await connect(databaseUrl(urls.app, db));
    expect(Number((await app.query('SELECT count(*) AS n FROM platform.tenant')).rows[0].n)).toBe(0);
    await app.end();
  });

  it('is idempotent', async () => {
    const catalog = await catalogCounts(shared);
    await provisionTenantDb(urls.migrator, id);
    const count = async () => [await inTenantDb('SELECT count(*) AS n FROM platform.role'), await inTenantDb('SELECT count(*) AS n FROM platform.tenant')];
    const before = await count();
    await provisionTenantDb(urls.migrator, id);
    expect(await count()).toEqual(before);
    await expectCopied(catalog);
    expect(await status()).toBe('active');
  });

  it('resumes after a partial run', async () => {
    await shared.query(`CREATE DATABASE ${db} OWNER erp_migrator`);
    await provisionTenantDb(urls.migrator, id);
    expect(await status()).toBe('active');
    expect(await inTenantDb('SELECT count(*) AS n FROM platform.tenant')).toBe(1);
  });

  it('leaves a non-provisioning tenant alone', async () => {
    await asCentral(() => shared.query("UPDATE platform.tenant SET status = 'active' WHERE id = $1", [id]));
    await provisionTenantDb(urls.migrator, id);
    expect((await shared.query('SELECT 1 FROM pg_database WHERE datname = $1', [db])).rowCount).toBe(0);
  });
});
