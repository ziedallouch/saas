// The manifest migration step (Documentation §7b), run at deploy after `npm run migrate`:
//
//   DATABASE_URL=postgres://erp_migrator@…/erp npm run catalog:sync -- services/platform-core/src/modules/hr/manifest.json [...]
//
// One transaction per manifest: a manifest that fails a check changes nothing, and the
// deploy fails with the reason. Then, if every manifest synced, every existing tenant's
// system roles receive what the templates gained: a tenant is seeded only when it is created,
// so without this a permission added to a manifest never reaches it. One transaction per tenant,
// under its own app.tenant_id (the role tables force RLS, even for erp_migrator).
// SYNC_TENANTS=<id>[,<id>...] limits that role top-up to those tenants (tests that share a database
// with parallel files use it); the manifest sync itself always covers every database.
import { readFileSync } from 'node:fs';
import type { TxHandle } from '@erp/contracts';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
// @ts-expect-error plain .mjs without types
import { dedicatedDatabases } from './lib/migrate-db.mjs';
import { DrizzleRoleRepository } from '../services/platform-core/src/modules/access/infrastructure/role.repository.drizzle';
import { ManifestError } from '../services/platform-core/src/modules/catalog/domain/manifest';
import { DrizzleCatalogRepository, syncManifestOn } from '../services/platform-core/src/modules/catalog/infrastructure/catalog.repository.drizzle';
import { DrizzleTenantDirectory } from '../services/platform-core/src/modules/tenancy/infrastructure/tenant-directory.drizzle';

const files = process.argv.slice(2).filter((a) => a !== '--');
if (!process.env.DATABASE_URL || !files.length) {
  console.error('usage: DATABASE_URL=<erp_migrator url> npm run catalog:sync -- <manifest.json> [...]');
  process.exit(1);
}

const shared = new pg.Client({ connectionString: process.env.DATABASE_URL });
await shared.connect();
const opened: pg.Client[] = [shared];
let at = 'shared database'; // where we are, so any failure names its database
try {
  // The shared database, then every dedicated one that exists; each gets the same manifests.
  const targets: { name: string; db: pg.Client }[] = [{ name: 'shared database', db: shared }];
  const dedicated = await dedicatedDatabases(shared, process.env.DATABASE_URL);
  for (const d of dedicated) {
    at = d.dbName;
    const c = new pg.Client({ connectionString: d.url });
    opened.push(c);
    await c.connect();
    targets.push({ name: d.dbName, db: c });
  }
  for (const { name, db } of targets) {
    at = name;
    for (const file of files) {
      await db.query('BEGIN');
      try {
        const report = await syncManifestOn(db, JSON.parse(readFileSync(file, 'utf8')));
        await db.query('COMMIT');
        console.log(`${name}: ${file}: ${JSON.stringify(report)}`);
      } catch (e) {
        await db.query('ROLLBACK');
        console.error(`${name}: ${file}: ${e instanceof ManifestError ? e.message : e}`);
        process.exitCode = 1;
        break;
      }
    }
    if (process.exitCode) break;
  }
  if (!process.exitCode) {
    const templates = await new DrizzleCatalogRepository(drizzle(shared)).systemRoles();
    const only = process.env.SYNC_TENANTS?.split(',').map((s) => s.trim()).filter(Boolean);
    const tenants = (await new DrizzleTenantDirectory(drizzle(shared)).list()).filter((t) => !only || only.includes(t.id));
    const roles = new DrizzleRoleRepository();
    // A dedicated tenant's roles go in its own database only: the shared FK would accept them silently.
    const where = new Map(targets.map((t) => [t.name, t.db]));
    let seeded = 0;
    for (const t of tenants) {
      const name = t.isolationMode === 'dedicated' ? t.dbName! : 'shared database';
      const db = where.get(name);
      if (!db) continue; // dedicated database not created yet, or mid-provisioning
      at = name;
      try {
        await db.query('BEGIN');
        await db.query("SELECT set_config('app.tenant_id', $1, true)", [t.id]);
        await roles.seedSystemRoles(db as unknown as TxHandle, t.id, templates);
        await db.query('COMMIT');
        seeded++;
      } catch (e) {
        await db.query('ROLLBACK');
        console.error(`${name}: system roles, tenant ${t.id}: ${e}`);
        process.exitCode = 1;
      }
    }
    console.log(`system roles: ${seeded} tenants brought up to ${templates.length} templates`);
  }
} catch (e) {
  console.error(`${at}: ${e}`);
  process.exitCode = 1;
} finally {
  for (const c of opened) await c.end();
}
