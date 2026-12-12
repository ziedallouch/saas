// Applies migrations/<schema>/*.sql in name order, as erp_migrator.
// Usage: DATABASE_URL=postgres://erp_migrator@host/erp node scripts/migrate.mjs [schema...]
import pg from 'pg';
import { dedicatedDatabases, migrateDatabase } from './lib/migrate-db.mjs';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const schemas = process.argv.slice(2).length ? process.argv.slice(2) : undefined;
  await migrateDatabase(client, schemas);
  // Stops at the first failure; the error names the database.
  for (const d of await dedicatedDatabases(client, process.env.DATABASE_URL)) {
    const target = new pg.Client({ connectionString: d.url });
    try {
      await target.connect();
      await migrateDatabase(target, schemas);
    } catch (e) {
      throw e.message.startsWith(`${d.dbName}: `) ? e : new Error(`${d.dbName}: ${e.message}`);
    } finally {
      await target.end();
    }
  }
} finally {
  await client.end();
}
