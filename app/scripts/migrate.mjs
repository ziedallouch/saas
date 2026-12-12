// Applies migrations/<schema>/*.sql in name order, as erp_migrator.
// Usage: DATABASE_URL=postgres://erp_migrator@host/erp node scripts/migrate.mjs [schema...]
import pg from 'pg';
import { migrateDatabase } from './lib/migrate-db.mjs';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await migrateDatabase(client, process.argv.slice(2).length ? process.argv.slice(2) : undefined);
} finally {
  await client.end();
}
