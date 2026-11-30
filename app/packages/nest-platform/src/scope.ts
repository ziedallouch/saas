import type { ErpContext } from '@erp/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';

// Scope enforcement in the query layer (Server_Architecture §4.2 step 7). RLS answers
// "which tenant"; scope answers "which records within it". Neither replaces the other:
// run the query through TenantConnectionProvider AND add this predicate.
//
//   self       → the record's employee is ctx.tenant.employeeId
//   department → the record's department is ctx.tenant.departmentId or below it in the tree
//   tenant     → no extra predicate
//
// Fails closed: no tenant, permission not held, or the id a scope needs missing → FALSE.
// Assumed: department means the subtree (Server_Architecture §4.2), not only the user's own
// department (Documentation §10 is looser) — a manager sees the teams under them.

export interface ScopeTarget {
  /** Column holding the record's owner. */
  employee: AnyPgColumn;
  /** Column holding the record's department. */
  department: AnyPgColumn;
  /** The org tree HR owns. It must have RLS too, so the walk never leaves the tenant. */
  departments: { table: PgTable; id: AnyPgColumn; parent: AnyPgColumn };
}

/**
 * The WHERE predicate for rows `permission` lets the caller see, to compose with the query's own:
 *   db.select().from(leave).where(and(eq(leave.year, 2026), scopeFilter(ctx, 'hr.leave.read', target)))
 */
export function scopeFilter(ctx: ErpContext, permission: string, t: ScopeTarget): SQL {
  const tenant = ctx.tenant;
  if (!tenant?.permissions.includes(permission)) return sql`false`;
  switch (tenant.scopes[permission]) {
    case 'tenant':
      return sql`true`;
    case 'department':
      if (!tenant.departmentId) return sql`false`;
      // UNION, not UNION ALL: a cycle in the tree ends the walk instead of looping.
      return sql`${t.department} IN (WITH RECURSIVE sub(id) AS (SELECT ${tenant.departmentId}::uuid UNION
                SELECT ${t.departments.id} FROM ${t.departments.table} JOIN sub ON ${t.departments.parent} = sub.id)
              SELECT id FROM sub)`;
    case 'self':
      if (!tenant.employeeId) return sql`false`;
      return sql`${t.employee} = ${tenant.employeeId}::uuid`;
    default:
      return sql`false`; // a permission with no scope recorded: deny
  }
}
