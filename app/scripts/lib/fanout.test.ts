import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connect, dropDatabase, lockDedicatedDbs, urls } from '../../packages/testing/src/index';
import { databaseUrl, dbNameFor } from '../../packages/nest-platform/src/tenant-location';
import { provisionTenantDb } from './provision-db';

const run = promisify(execFile);
const env = { ...process.env, DATABASE_URL: urls.migrator };
let id: string;
let db: string;
let shared: Awaited<ReturnType<typeof connect>>;

const inTenant = async (url: string, q: string) => {
  const c = await connect(url);
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
    const n = Number((await c.query(q)).rows[0].n);
    await c.query('COMMIT');
    return n;
  } finally { await c.end(); }
};

let unlockDbs: () => Promise<void>;
beforeAll(async () => { unlockDbs = await lockDedicatedDbs(); }, 300_000); // waits for the other dedicated-database files
afterAll(async () => { await unlockDbs(); });

beforeEach(async () => {
  id = randomUUID();
  db = dbNameFor(id);
  shared = await connect(urls.migrator);
  await shared.query('BEGIN');
  await shared.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
  await shared.query("INSERT INTO platform.tenant (id, name, isolation_mode, status, db_server, db_name) VALUES ($1, 'fanout test', 'dedicated', 'provisioning', 'main', $2)", [id, db]);
  await shared.query('COMMIT');
  await provisionTenantDb(urls.migrator, id);
}, 60_000);

afterEach(async () => {
  await dropDatabase(shared, db);
  await shared.query('BEGIN');
  await shared.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
  await shared.query('DELETE FROM platform.tenant WHERE id = $1', [id]);
  await shared.query('COMMIT');
  await shared.end();
});

describe('fan-out over dedicated databases', () => {
  it('migrate applies to dedicated databases', async () => {
    const t = await connect(databaseUrl(urls.migrator, db));
    // Undo 0007 for real, so replaying it can succeed.
    await t.query('ALTER TABLE hr.mission_order DROP COLUMN transport_mode, DROP COLUMN currency, DROP COLUMN cost_transport, DROP COLUMN cost_accommodation, DROP COLUMN cost_meals, DROP COLUMN cost_other');
    await t.query("DELETE FROM hr.schema_migrations WHERE version = '0007_mission_transport_costs.sql'");
    await t.end();
    await run('node', ['scripts/migrate.mjs'], { env });
    const c = await connect(databaseUrl(urls.migrator, db));
    expect((await c.query("SELECT count(*) AS n FROM hr.schema_migrations WHERE version = '0007_mission_transport_costs.sql'")).rows[0].n).toBe('1');
    expect((await c.query("SELECT count(*) AS n FROM information_schema.columns WHERE table_schema = 'hr' AND table_name = 'mission_order' AND column_name = 'transport_mode'")).rows[0].n).toBe('1');
    await c.end();
  }, 60_000);

  it('migrate names the dedicated database that fails', async () => {
    const t = await connect(databaseUrl(urls.migrator, db));
    await t.query('DROP SCHEMA hr CASCADE'); // hr history gone, migrations replay onto a broken base
    await t.query('DROP SCHEMA platform CASCADE');
    await t.end();
    await expect(run('node', ['scripts/migrate.mjs'], { env })).rejects.toMatchObject({ stderr: expect.stringContaining(db) });
  }, 60_000);

  it('sync tops up dedicated roles in their own database only', async () => {
    const dedicated = databaseUrl(urls.migrator, db);
    const roles = 'SELECT count(*) AS n FROM platform.role';
    const before = await inTenant(dedicated, roles);
    expect(before).toBeGreaterThan(0);
    const t = await connect(dedicated);
    await t.query('BEGIN');
    await t.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
    await t.query('DELETE FROM platform.role WHERE is_system');
    await t.query('COMMIT');
    await t.end();
    await run('npx', ['vite-node', 'scripts/sync-manifests.ts', 'services/platform-core/src/modules/hr/manifest.json'], { env: { ...env, SYNC_TENANTS: id }, shell: true });
    expect(await inTenant(dedicated, roles)).toBe(before);
    expect(await inTenant(urls.migrator, roles)).toBe(0);
  }, 120_000);

  it('migrate skips a tenant that is still provisioning', async () => {
    const t = await connect(databaseUrl(urls.migrator, db));
    await t.query("DELETE FROM hr.schema_migrations WHERE version = '0007_mission_transport_costs.sql'"); // replaying it would fail
    await t.end();
    await shared.query('BEGIN');
    await shared.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
    await shared.query("UPDATE platform.tenant SET status = 'provisioning' WHERE id = $1", [id]);
    await shared.query('COMMIT');
    await run('node', ['scripts/migrate.mjs'], { env }); // exit 0: the database was not touched
  }, 60_000);

  it('a dedicated database that cannot be connected to is named by migrate and by sync', async () => {
    await shared.query(`ALTER DATABASE ${db} ALLOW_CONNECTIONS false`);
    await expect(run('node', ['scripts/migrate.mjs'], { env })).rejects.toMatchObject({ stderr: expect.stringContaining(db) });
    await expect(run('npx', ['vite-node', 'scripts/sync-manifests.ts', 'services/platform-core/src/modules/hr/manifest.json'], { env: { ...env, SYNC_TENANTS: id }, shell: true }))
      .rejects.toMatchObject({ stderr: expect.stringContaining(db) });
  }, 120_000);
});
