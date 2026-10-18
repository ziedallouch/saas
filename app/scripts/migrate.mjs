// Applies migrations/<schema>/*.sql in name order, as erp_migrator.
// One history table per schema, so each owner migrates independently (Server_Architecture §6.3).
// Usage: DATABASE_URL=postgres://erp_migrator@host/erp node scripts/migrate.mjs [schema...]
import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';

const root = new URL('../migrations/', import.meta.url);
const schemas = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync(root);

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const { rows } = await client.query('SELECT current_user AS u');
  if (rows[0].u !== 'erp_migrator') throw new Error(`must run as erp_migrator, not ${rows[0].u}`);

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
        throw new Error(`${schema}/${file}: ${e.message}`);
      }
    }
  }
} finally {
  await client.end();
}
