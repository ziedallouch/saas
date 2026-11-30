// The manifest migration step (Documentation §7b), run at deploy after `npm run migrate`:
//
//   DATABASE_URL=postgres://erp_migrator@…/erp npm run catalog:sync -- services/platform-core/src/modules/hr/manifest.json [...]
//
// One transaction per manifest: a manifest that fails a check changes nothing, and the
// deploy fails with the reason.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { ManifestError } from '../services/platform-core/src/modules/catalog/domain/manifest';
import { syncManifestOn } from '../services/platform-core/src/modules/catalog/infrastructure/catalog.repository.drizzle';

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
} finally {
  await db.end();
}
