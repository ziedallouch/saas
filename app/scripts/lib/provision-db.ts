// Creates and fills the database of a 'provisioning' dedicated tenant, then activates it.
// Runs with erp_migrator credentials, never in the API. Every step is repeatable, so a crashed run
// is finished by running it again.
import type { TxHandle } from '@erp/contracts';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { databaseUrl } from '../../packages/nest-platform/src/tenant-location';
import { DrizzleRoleRepository } from '../../services/platform-core/src/modules/access/infrastructure/role.repository.drizzle';
import { DrizzleCatalogRepository } from '../../services/platform-core/src/modules/catalog/infrastructure/catalog.repository.drizzle';
// @ts-expect-error plain .mjs without types
import { migrateDatabase } from './migrate-db.mjs';

/** FK order. Global catalog tables, copied as-is into every dedicated database. */
export const CATALOG_TABLES = ['module', 'feature', 'feature_prerequisite', 'permission', 'system_role',
  'navigation_item', 'pack', 'pack_version', 'pack_feature'].map((t) => `platform.${t}`);

// From dev/initdb/01-roles.sql, CREATE SCHEMA onward. Keep the two in sync.
const SCHEMAS = ['platform', 'hr', 'workflow'];
const grantsSql = [
  ...SCHEMAS.map((s) => `CREATE SCHEMA IF NOT EXISTS ${s} AUTHORIZATION erp_migrator`),
  'REVOKE ALL ON SCHEMA public FROM PUBLIC',
  ...SCHEMAS.map((s) => `GRANT USAGE ON SCHEMA ${s} TO erp_app`),
  ...SCHEMAS.map((s) => `ALTER DEFAULT PRIVILEGES FOR ROLE erp_migrator IN SCHEMA ${s} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO erp_app`),
  ...SCHEMAS.map((s) => `ALTER DEFAULT PRIVILEGES FOR ROLE erp_migrator IN SCHEMA ${s} GRANT USAGE, SELECT ON SEQUENCES TO erp_app`),
];

const withTenant = async <T>(c: pg.Client, id: string, fn: () => Promise<T>): Promise<T> => {
  await c.query('BEGIN');
  try {
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
    const out = await fn();
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  }
};

export async function provisionTenantDb(migratorUrl: string, tenantId: string): Promise<void> {
  const log = (s: string) => console.log(`[${tenantId}] ${s}`);
  let step = 'lock';
  const shared = new pg.Client({ connectionString: migratorUrl });
  await shared.connect();
  let target: pg.Client | undefined;
  let locked = false;
  try {
    // Session-level, held on this client for the whole run and released in finally.
    locked = (await shared.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [tenantId])).rows[0].ok;
    if (!locked) return log('another run holds the lock, skipping');

    step = 'read tenant';
    log(step);
    const central = await withTenant(shared, tenantId, async () =>
      (await shared.query('SELECT status, db_name, row_to_json(t) AS row FROM platform.tenant t WHERE id = $1', [tenantId])).rows[0]);
    if (!central || central.status !== 'provisioning') return log('not provisioning, skipping');
    const dbName: string = central.db_name;
    if (!/^erp_t_[0-9a-f]{32}$/.test(dbName ?? '')) throw new Error(`bad db_name ${dbName}`);

    step = 'create database';
    log(step);
    if (!(await shared.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName])).rowCount) {
      await shared.query(`CREATE DATABASE ${dbName} OWNER erp_migrator`);
    }
    // Always, so a crash between CREATE and here is repaired. The owner keeps CONNECT.
    await shared.query(`REVOKE CONNECT ON DATABASE ${dbName} FROM PUBLIC`);
    await shared.query(`GRANT CONNECT ON DATABASE ${dbName} TO erp_app`);

    target = new pg.Client({ connectionString: databaseUrl(migratorUrl, dbName) });
    await target.connect();

    step = 'schema and grants';
    log(step);
    for (const sql of grantsSql) await target.query(sql);

    step = 'migrate';
    log(step);
    await migrateDatabase(target);

    step = 'copy catalog';
    log(step);
    // A trigger freezes published pack versions, so they go in unpublished, get their features,
    // and are published last. A version already published in the target is complete: skipped.
    // One snapshot of the whole catalog: a catalog change landing between two table reads would break the FKs.
    const snapshot = new Map<string, Record<string, unknown>[]>();
    await shared.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      for (const table of CATALOG_TABLES) {
        snapshot.set(table, (await shared.query(`SELECT coalesce(json_agg(t), '[]'::json) AS rows FROM ${table} t`)).rows[0].rows);
      }
    } finally { await shared.query('COMMIT'); }
    let versions = '[]';
    for (const table of CATALOG_TABLES) {
      let rows = snapshot.get(table)!;
      if (table === 'platform.pack_version') {
        versions = JSON.stringify(rows);
        rows = rows.map((r) => ({ ...r, published_at: null }));
      }
      const guard = table === 'platform.pack_feature'
        ? ' WHERE NOT EXISTS (SELECT 1 FROM platform.pack_version v WHERE v.id = r.pack_version_id AND v.published_at IS NOT NULL)' : '';
      // json_populate_recordset keeps every column type (arrays, jsonb) intact.
      if (rows.length) {
        await target.query(`INSERT INTO ${table} SELECT * FROM json_populate_recordset(null::${table}, $1::json) r${guard} ON CONFLICT DO NOTHING`, [JSON.stringify(rows)]);
      }
    }
    await target.query('UPDATE platform.pack_version v SET published_at = s.published_at FROM json_populate_recordset(null::platform.pack_version, $1::json) s WHERE v.id = s.id AND v.published_at IS NULL AND s.published_at IS NOT NULL', [versions]);

    step = 'copy tenant row';
    log(step);
    await withTenant(target, tenantId, () => target!.query(
      'INSERT INTO platform.tenant SELECT * FROM json_populate_record(null::platform.tenant, $1::json) ON CONFLICT DO NOTHING', [JSON.stringify(central.row)]));

    step = 'seed system roles';
    log(step);
    const templates = await new DrizzleCatalogRepository(drizzle(shared)).systemRoles();
    await withTenant(target, tenantId, () => new DrizzleRoleRepository().seedSystemRoles(target as unknown as TxHandle, tenantId, templates));

    step = 'activate';
    log(step);
    await withTenant(shared, tenantId, () => shared.query("UPDATE platform.tenant SET status = 'active', status_changed_at = now() WHERE id = $1 AND status = 'provisioning'", [tenantId]));
    log('done');
  } catch (e) {
    throw new Error(`[${tenantId}] ${step}: ${e instanceof Error ? e.message : e}`);
  } finally {
    await target?.end();
    if (locked) await shared.query('SELECT pg_advisory_unlock(hashtext($1))', [tenantId]);
    await shared.end();
  }
}
