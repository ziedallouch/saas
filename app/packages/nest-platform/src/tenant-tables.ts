import type { ClientBase } from 'pg';

// Every tenant-scoped table, read from the catalog — never a hardcoded list (Task_Plan
// Phase 3). Reused by export, hard delete and the future dedicated-DB migration.
// Order: a table comes after every table it references, so export/copy runs in this order
// and hard delete runs it reversed.

const TABLES = `
  SELECT c.oid, n.nspname || '.' || c.relname AS name
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
  WHERE c.relkind IN ('r', 'p') AND n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'
  ORDER BY name`;

const FKS = `SELECT conrelid AS child, confrelid AS parent FROM pg_constraint WHERE contype = 'f'`;

export async function tenantTables(db: ClientBase): Promise<string[]> {
  const tables = (await db.query<{ oid: number; name: string }>(TABLES)).rows;
  const fks = (await db.query<{ child: number; parent: number }>(FKS)).rows;

  const name = new Map(tables.map((t) => [t.oid, t.name]));
  const parents = new Map(tables.map((t) => [t.oid, new Set<number>()]));
  for (const { child, parent } of fks) {
    // Only edges between tenant tables matter; self-references do not constrain order.
    if (child !== parent && name.has(parent)) parents.get(child)?.add(parent);
  }

  const out: string[] = [];
  while (parents.size) {
    const ready = [...parents].filter(([, ps]) => ps.size === 0).map(([oid]) => oid);
    if (!ready.length) throw new Error(`FK cycle among: ${[...parents.keys()].map((o) => name.get(o)).join(', ')}`);
    for (const oid of ready) {
      out.push(name.get(oid)!);
      parents.delete(oid);
      for (const ps of parents.values()) ps.delete(oid);
    }
  }
  return out;
}
