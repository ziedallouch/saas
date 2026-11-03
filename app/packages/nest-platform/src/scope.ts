import type { ErpContext } from '@erp/contracts';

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
  /** Column holding the record's owner, e.g. 'r.employee_id'. */
  employee: string;
  /** Column holding the record's department, e.g. 'r.department_id'. */
  department: string;
  /** The org tree HR owns. It must have RLS too, so the walk never leaves the tenant. */
  departments: { table: string; parent: string };
}

export interface ScopeFilter { sql: string; params: unknown[] }

// Interpolated into SQL, so only developer-written identifiers — never request input.
const IDENT = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/;

/**
 * The WHERE predicate for rows `permission` lets the caller see. `firstParam` is the
 * number of its first placeholder, so it composes with the query's own parameters:
 *   const f = scopeFilter(ctx, 'hr.leave.read', target, 2);
 *   db.query(`SELECT … FROM hr.leave_request r WHERE r.year = $1 AND ${f.sql}`, [2026, ...f.params]);
 */
export function scopeFilter(ctx: ErpContext, permission: string, t: ScopeTarget, firstParam = 1): ScopeFilter {
  for (const id of [t.employee, t.department, t.departments.table, t.departments.parent]) {
    if (!IDENT.test(id)) throw new Error(`scopeFilter: '${id}' is not a plain SQL identifier`);
  }
  const tenant = ctx.tenant;
  if (!tenant?.permissions.includes(permission)) return { sql: 'FALSE', params: [] };
  const p = `$${firstParam}`;
  switch (tenant.scopes[permission]) {
    case 'tenant':
      return { sql: 'TRUE', params: [] };
    case 'department':
      if (!tenant.departmentId) return { sql: 'FALSE', params: [] };
      // UNION, not UNION ALL: a cycle in the tree ends the walk instead of looping.
      return {
        sql: `${t.department} IN (WITH RECURSIVE sub(id) AS (SELECT ${p}::uuid UNION
                SELECT d.id FROM ${t.departments.table} d JOIN sub ON d.${t.departments.parent} = sub.id)
              SELECT id FROM sub)`,
        params: [tenant.departmentId],
      };
    case 'self':
      if (!tenant.employeeId) return { sql: 'FALSE', params: [] };
      return { sql: `${t.employee} = ${p}::uuid`, params: [tenant.employeeId] };
    default:
      return { sql: 'FALSE', params: [] }; // a permission with no scope recorded: deny
  }
}
