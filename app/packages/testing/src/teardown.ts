import { connect, urls } from './index';

// Vitest global teardown: tests share the dev database and register throwaway modules (`m` or `v` + 8 hex), which
// otherwise pile up in the catalog, the Roles editor and, via catalog:sync, real tenants' system roles.
// shortcut: tenant-scoped copies (roles in throwaway tenants) stay; RLS hides them from erp_migrator. Clean per tenant if they matter.
const TEST_MODULE = '^[mv][0-9a-f]{8}$';

export async function teardown() {
  const db = await connect(urls.migrator).catch((e: Error) => {
    console.warn(`test module cleanup skipped: ${e.message}`); // unit-only runs need no database
    return null;
  });
  if (!db) return;
  try {
    await db.query('BEGIN');
    await db.query(`CREATE TEMP TABLE tm ON COMMIT DROP AS SELECT id FROM platform.module WHERE code ~ $1`, [TEST_MODULE]);
    await db.query(`CREATE TEMP TABLE tf ON COMMIT DROP AS SELECT f.id FROM platform.feature f JOIN tm ON tm.id = f.module_id`);
    // Test packs are published and frozen; only they hold test features. The trigger is back on before COMMIT.
    await db.query('ALTER TABLE platform.pack_feature DISABLE TRIGGER frozen');
    await db.query('DELETE FROM platform.pack_feature WHERE feature_id IN (SELECT id FROM tf)');
    await db.query('ALTER TABLE platform.pack_feature ENABLE TRIGGER frozen');
    await db.query('DELETE FROM platform.navigation_item WHERE module_id IN (SELECT id FROM tm) OR feature_id IN (SELECT id FROM tf)');
    await db.query('DELETE FROM platform.feature_prerequisite WHERE feature_id IN (SELECT id FROM tf) OR requires_feature_id IN (SELECT id FROM tf)');
    await db.query('DELETE FROM platform.system_role WHERE module_id IN (SELECT id FROM tm)');
    await db.query('DELETE FROM platform.permission WHERE module_id IN (SELECT id FROM tm)');
    await db.query('DELETE FROM platform.feature WHERE module_id IN (SELECT id FROM tm)');
    await db.query('DELETE FROM platform.module WHERE id IN (SELECT id FROM tm)');
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    await db.end();
  }
}
