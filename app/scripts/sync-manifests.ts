// The manifest migration step (Documentation §7b), run at deploy after `npm run migrate`:
//
//   DATABASE_URL=postgres://erp_migrator@…/erp npm run catalog:sync -- services/platform-core/src/modules/hr/manifest.json [...]
//
// One transaction per manifest: a manifest that fails a check changes nothing, and the
// deploy fails with the reason. Then, if every manifest synced, every existing tenant's
// system roles receive what the templates gained: a tenant is seeded only when it is created,
// so without this a permission added to a manifest never reaches it. One transaction per tenant,
// under its own app.tenant_id (the role tables force RLS, even for erp_migrator).
import { readFileSync } from 'node:fs';
import type { TxHandle } from '@erp/contracts';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { DrizzleRoleRepository } from '../services/platform-core/src/modules/access/infrastructure/role.repository.drizzle';
import { ManifestError } from '../services/platform-core/src/modules/catalog/domain/manifest';
import { DrizzleCatalogRepository, syncManifestOn } from '../services/platform-core/src/modules/catalog/infrastructure/catalog.repository.drizzle';
import { DrizzleTenantDirectory } from '../services/platform-core/src/modules/tenancy/infrastructure/tenant-directory.drizzle';

const files = process.argv.slice(2).filter((a) => a !== '--');
if (!process.env.DATABASE_URL || !files.length) {
  console.error('usage: DATABASE_URL=<erp_migrator url> npm run catalog:sync -- <manifest.json> [...]');
  process.exit(1);
}

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  for (const file of files) {
    await db.query('BEGIN');
    try {
      const report = await syncManifestOn(db, JSON.parse(readFileSync(file, 'utf8')));
      await db.query('COMMIT');
      console.log(`${file}: ${JSON.stringify(report)}`);
    } catch (e) {
      await db.query('ROLLBACK');
      console.error(`${file}: ${e instanceof ManifestError ? e.message : e}`);
      process.exitCode = 1;
      break;
    }
  }
  if (!process.exitCode) {
    const orm = drizzle(db);
    const templates = await new DrizzleCatalogRepository(orm).systemRoles();
    const tenants = await new DrizzleTenantDirectory(orm).list();
    const roles = new DrizzleRoleRepository();
    for (const t of tenants) {
      await db.query('BEGIN');
      try {
        await db.query("SELECT set_config('app.tenant_id', $1, true)", [t.id]);
        await roles.seedSystemRoles(db as unknown as TxHandle, t.id, templates);
        await db.query('COMMIT');
      } catch (e) {
        await db.query('ROLLBACK');
        console.error(`system roles, tenant ${t.id}: ${e}`);
        process.exitCode = 1;
      }
    }
    console.log(`system roles: ${tenants.length} tenants brought up to ${templates.length} templates`);
  }
} finally {
  await db.end();
}
