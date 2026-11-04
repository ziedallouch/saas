import type { ClientBase } from 'pg';
import { tenantTables } from './tenant-tables';

// Hard delete in the shared-DB model (Documentation §9): DELETE every tenant-scoped table,
// children first, in the caller's transaction, and verify zero rows remain before the
// caller commits. The exact inverse of the export (same enumeration, opposite order).
//
// - The table list comes from schema metadata, never an array: a new table is covered the
//   day it ships, and a gap cannot surface only at audit.
// - Tables commented 'erp:retain' (migration 0010) are copied to platform.retained_record
//   first: statutory retention outlives the tenant (Q8).
// - Only a soft-deleted tenant: the staged lifecycle is the safety net, not this function.
//
// Runs as erp_migrator from scripts/hard-delete-tenant.ts: the app role deliberately cannot
// delete append-only tables. FORCE RLS applies to the owner too, hence the SET LOCAL.

export class HardDeleteError extends Error {}

export interface HardDeleteReport { deleted: Record<string, number>; retained: Record<string, number> }

const quote = (table: string) => table.split('.').map((p) => `"${p.replace(/"/g, '""')}"`).join('.');

export async function hardDeleteTenant(db: ClientBase, tenantId: string): Promise<HardDeleteReport> {
  await db.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
  const { rows: [t] } = await db.query('SELECT status FROM platform.tenant WHERE id = $1 FOR UPDATE', [tenantId]);
  if (!t) throw new HardDeleteError(`tenant ${tenantId} not found`);
  if (t.status !== 'soft_deleted') throw new HardDeleteError(`tenant ${tenantId} is ${t.status}; only a soft-deleted tenant is hard-deleted`);

  const tables = (await tenantTables(db)).reverse(); // children before parents
  const retain = new Set((await db.query(
    `SELECT n.nspname || '.' || c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE obj_description(c.oid, 'pg_class') = 'erp:retain'`,
  )).rows.map((r) => r.name));

  const report: HardDeleteReport = { deleted: {}, retained: {} };
  for (const table of tables) {
    if (retain.has(table)) {
      report.retained[table] = (await db.query(
        `INSERT INTO platform.retained_record (source_tenant_id, source_table, row)
         SELECT $1, $2, to_jsonb(t) FROM ${quote(table)} t WHERE t.tenant_id = $1`, [tenantId, table],
      )).rowCount ?? 0;
    }
    report.deleted[table] = (await db.query(`DELETE FROM ${quote(table)} WHERE tenant_id = $1`, [tenantId])).rowCount ?? 0;
  }
  report.deleted['platform.tenant'] = (await db.query('DELETE FROM platform.tenant WHERE id = $1', [tenantId])).rowCount ?? 0;

  // Verify before the caller commits: anything left means the enumeration missed something.
  for (const table of tables) {
    const { rows: [{ n }] } = await db.query(`SELECT count(*)::int AS n FROM ${quote(table)} WHERE tenant_id = $1`, [tenantId]);
    if (n) throw new HardDeleteError(`${n} rows of ${tenantId} remain in ${table}`);
  }
  if ((await db.query('SELECT 1 FROM platform.tenant WHERE id = $1', [tenantId])).rowCount) {
    throw new HardDeleteError(`tenant row ${tenantId} remains`);
  }
  return report;
}
