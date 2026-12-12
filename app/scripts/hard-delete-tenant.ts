// Hard-deletes one tenant (Documentation §9) — irreversible, so an operator runs it by hand:
//
//   DATABASE_URL=<erp_migrator url> ERP_DATABASE_URL=<erp_app url> \
//     npm run tenant:hard-delete -- <tenantId> --export-to <file.ndjson> [--explicit-request]
//
// 1. Refuses unless the tenant is soft-deleted and its grace period (30 days) has passed —
//    or --explicit-request: the client asked for erasure, which skips the wait.
// 2. Exports the tenant to the file first, through the app path (erp_app, RLS, logged as
//    admin access). That file is the GDPR evidence and the client's copy.
// 3. Deletes in one transaction as erp_migrator, retaining 'erp:retain' tables, and commits
//    only after verifying zero rows remain.
//
// shortcut: the Keycloak group and users are not deleted yet — Phase 2 (Keycloak) adds it.
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { ErpContext } from '@erp/contracts';
import { exportTenant, HardDeleteError, hardDeleteTenant, TenantConnectionProvider } from '@erp/nest-platform';
import pg from 'pg';

const GRACE_DAYS = 30; // the low end of the 30–90 days in §9

const args = process.argv.slice(2).filter((a) => a !== '--');
const flag = (name: string) => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const exportTo = flag('export-to');
const explicit = args.includes('--explicit-request');
const [tenantId] = args.filter((a) => !a.startsWith('--'));
if (!tenantId || !exportTo || !process.env.DATABASE_URL || !process.env.ERP_DATABASE_URL) {
  console.error('usage: DATABASE_URL=<erp_migrator> ERP_DATABASE_URL=<erp_app> npm run tenant:hard-delete -- <tenantId> --export-to <file> [--explicit-request]');
  process.exit(1);
}

const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
const app = new pg.Pool({ connectionString: process.env.ERP_DATABASE_URL, max: 1 });
await owner.connect();
try {
  // 1. Preconditions (read under RLS: FORCE applies to the owner too).
  await owner.query('BEGIN');
  await owner.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
  const { rows: [t] } = await owner.query('SELECT status, status_changed_at, isolation_mode FROM platform.tenant WHERE id = $1', [tenantId]);
  await owner.query('COMMIT');
  if (!t) throw new HardDeleteError(`tenant ${tenantId} not found`);
  // shortcut: the export and delete below reach only the shared database; dropping a dedicated one comes later.
  if (t.isolation_mode === 'dedicated') throw new HardDeleteError('not supported for dedicated tenants yet');
  if (t.status !== 'soft_deleted') throw new HardDeleteError(`tenant is ${t.status}; soft-delete it first`);
  const ends = new Date(t.status_changed_at.getTime() + GRACE_DAYS * 86_400_000);
  if (!explicit && ends > new Date()) throw new HardDeleteError(`grace period runs until ${ends.toISOString()} (or pass --explicit-request)`);

  // 2. Export first. A failed or partial export stops everything.
  const now = Date.now();
  const ctx: ErpContext = {
    v: 1, requestId: randomUUID(), issuedAt: now, expiresAt: now + 30_000,
    subject: { userId: 'system:hard-delete', username: 'system' },
    platform: { roles: ['super-admin'], actingOnTenantId: tenantId },
  };
  const file = createWriteStream(exportTo, { flags: 'wx' }); // never overwrite an earlier export
  const trailer = await exportTenant(new TenantConnectionProvider(app), ctx, async (line) => {
    if (!file.write(line)) await once(file, 'drain');
  });
  file.end();
  await once(file, 'finish');
  console.log(`exported ${trailer.rows} rows to ${exportTo} (sha256 ${trailer.sha256})`);

  // 3. Delete, verify, commit.
  await owner.query('BEGIN');
  try {
    const report = await hardDeleteTenant(owner, tenantId);
    await owner.query('COMMIT');
    console.log(`hard-deleted ${tenantId}: ${JSON.stringify(report)}`);
  } catch (e) {
    await owner.query('ROLLBACK');
    throw e;
  }
} catch (e) {
  console.error(e instanceof HardDeleteError ? e.message : e);
  process.exitCode = 1;
} finally {
  await owner.end();
  await app.end();
}
