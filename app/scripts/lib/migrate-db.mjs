// Applies migrations/<schema>/*.sql in name order to the database `client` is connected to.
// One history table per schema, so each owner migrates independently (Server_Architecture §6.3).
import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('../../migrations/', import.meta.url);

// platform first: hr and workflow tables reference platform.tenant, which an empty database lacks.
const allSchemas = () => readdirSync(root).sort((a, b) => (b === 'platform') - (a === 'platform') || a.localeCompare(b));

/** Dedicated databases that exist and are not mid-provisioning (provisioning migrates and fills its own), as { id, dbName, url } with url = baseUrl pointing at that database. */
export async function dedicatedDatabases(client, baseUrl) {
  const { rows } = await client.query(
    "SELECT d.id, d.db_name FROM platform.tenant_directory d JOIN pg_database p ON p.datname = d.db_name WHERE d.isolation_mode = 'dedicated' AND d.status <> 'provisioning' ORDER BY d.db_name");
  return rows.map((r) => {
    const u = new URL(baseUrl);
    u.pathname = '/' + r.db_name; // same as databaseUrl() in nest-platform; that one is TypeScript, this runs under plain node
    return { id: r.id, dbName: r.db_name, url: u.toString() };
  });
}

// Every failure names the database; the per-file errors below already do.
export async function migrateDatabase(client, schemas = allSchemas()) {
  try {
    await migrateDatabaseUnnamed(client, schemas);
  } catch (e) {
    const prefix = `${client.database}: `;
    throw e.message.startsWith(prefix) ? e : new Error(prefix + e.message);
  }
}

async function migrateDatabaseUnnamed(client, schemas) {
  const { rows } = await client.query('SELECT current_user AS u, current_database() AS db');
  if (rows[0].u !== 'erp_migrator') throw new Error(`must run as erp_migrator, not ${rows[0].u}`);
  const db = rows[0].db;

  for (const schema of schemas) {
    const history = `"${schema}".schema_migrations`;
    await client.query(`CREATE TABLE IF NOT EXISTS ${history} (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    // The schema's default privileges would otherwise let the app rewrite migration history.
    await client.query(`REVOKE ALL ON ${history} FROM erp_app`);
    const done = new Set((await client.query(`SELECT version FROM ${history}`)).rows.map((r) => r.version));
    const dir = new URL(`${schema}/`, root);
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(file)) continue;
      await client.query('BEGIN');
      try {
        await client.query(readFileSync(new URL(file, dir), 'utf8'));
        await client.query(`INSERT INTO ${history} (version) VALUES ($1)`, [file]);
        await client.query('COMMIT');
        console.log(`${schema}/${file} applied`);
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`${db}: ${schema}/${file}: ${e.message}`);
      }
    }
  }
}
