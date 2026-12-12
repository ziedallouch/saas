// Provisions every dedicated tenant still in 'provisioning':
//   DATABASE_URL=postgres://erp_migrator@…/erp npm run tenant:provision-dbs [-- --watch]
// DATABASE_URL must be a direct connection to Postgres, not the transaction-mode pooler:
// provisioning holds a session-level advisory lock.
import pg from 'pg';
import { provisionTenantDb } from './lib/provision-db';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('usage: DATABASE_URL=<erp_migrator url, direct not pooled> npm run tenant:provision-dbs [-- --watch]');
  process.exit(1);
}

async function once(): Promise<void> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  let ids: string[];
  try {
    ids = (await c.query("SELECT id FROM platform.tenant_directory WHERE status = 'provisioning' AND isolation_mode = 'dedicated'")).rows.map((r) => r.id);
  } finally { await c.end(); }
  for (const id of ids) {
    try { await provisionTenantDb(url!, id); } catch (e) { console.error(String(e)); process.exitCode = 1; }
  }
}

const watch = process.argv.includes('--watch');
do {
  try { await once(); } catch (e) { console.error(String(e)); process.exitCode = 1; }
  if (watch) await new Promise((r) => setTimeout(r, 10_000));
} while (watch);
