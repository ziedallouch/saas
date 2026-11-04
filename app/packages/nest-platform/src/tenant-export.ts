import { createHash } from 'node:crypto';
import type { ErpContext } from '@erp/contracts';
import type { TenantConnectionProvider } from './tenant-connection';
import { tenantTables } from './tenant-tables';

// Per-tenant export (Documentation §8 item 5, §9): one machinery for the paid data dump, the
// GDPR deletion evidence, and moving a client to a dedicated database.
//
// - Tables come from schema metadata (tenantTables), never a list: a new table is exported
//   the day it ships. Same enumeration hard delete will use.
// - Parents before children (FK order), so the file loads straight into an empty database.
// - One read-only snapshot transaction under RLS: consistent, and only this tenant's rows.
// - Newline-delimited JSON: header, one line per row, then a trailer with row counts and the
//   SHA-256 of every line before it. No trailer = incomplete; a matching hash = untampered.
//
// shortcut: values are as node-postgres returns them (dates as ISO strings, numerics as
// strings). Fine for every column type in use; revisit when a bytea column appears.

export interface ExportTrailer { type: 'trailer'; counts: Record<string, number>; rows: number; sha256: string }

const quote = (table: string) => table.split('.').map((p) => `"${p.replace(/"/g, '""')}"`).join('.');

export async function exportTenant(
  provider: TenantConnectionProvider, ctx: ErpContext, write: (line: string) => Promise<void>, now = new Date(),
): Promise<ExportTrailer> {
  const tenantId = ctx.tenant?.tenantId ?? ctx.platform?.actingOnTenantId;
  return provider.run(ctx, async (db) => {
    const hash = createHash('sha256');
    const emit = (obj: unknown) => {
      const line = `${JSON.stringify(obj)}\n`;
      hash.update(line);
      return write(line);
    };
    const tables = ['platform.tenant', ...(await tenantTables(db))];
    await emit({ type: 'header', format: 'erp-tenant-export', version: 1, tenantId, exportedAt: now.toISOString(), tables });

    const counts: Record<string, number> = {};
    for (const table of tables) {
      counts[table] = 0;
      // A cursor, so a large table never sits in memory whole.
      await db.query(`DECLARE rows NO SCROLL CURSOR FOR SELECT * FROM ${quote(table)}`);
      for (;;) {
        const { rows } = await db.query('FETCH 1000 FROM rows');
        if (!rows.length) break;
        for (const row of rows) {
          // RLS already filters; a foreign row here means a broken policy — stop, never ship it.
          const owner = table === 'platform.tenant' ? row.id : row.tenant_id;
          if (owner !== tenantId) throw new Error(`export: ${table} returned a row of another tenant`);
          await emit({ type: 'row', table, row });
          counts[table]++;
        }
      }
      await db.query('CLOSE rows');
    }
    const trailer: ExportTrailer = {
      type: 'trailer', counts, rows: Object.values(counts).reduce((a, b) => a + b, 0), sha256: hash.digest('hex'),
    };
    await write(`${JSON.stringify(trailer)}\n`);
    return trailer;
  }, { snapshot: true });
}
