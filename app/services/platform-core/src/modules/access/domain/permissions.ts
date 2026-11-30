import type { Scope, UserPermissions } from '@erp/contracts';

// The permission resolution rule (Server_Architecture §3.3): user → tenant roles → effective permissions.
// employeeId and departmentId, which the `self` and `department` scopes need, come from the
// PeopleDirectory port (application/caller-permissions.ts); without them those scopes match nothing.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RANK: Record<Scope, number> = { self: 1, department: 2, tenant: 3 };

/** user_role.user_id is a Keycloak sub (uuid); anything else (a system principal) holds no roles. */
export const holdsRoles = (userId: string) => UUID.test(userId);

/** The union of the user's grants, keeping the widest scope per permission. Permissions keep row order. */
export function effectiveScopes(rows: { permission: string; scope: Scope }[]): UserPermissions {
  const scopes: Record<string, Scope> = {};
  for (const { permission, scope } of rows) {
    if (!scopes[permission] || RANK[scope] > RANK[scopes[permission]]) scopes[permission] = scope;
  }
  return { permissions: Object.keys(scopes), scopes };
}
