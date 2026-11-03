import { Inject, Injectable } from '@nestjs/common';
import type { ErpContext, UserPermissions } from '@erp/contracts';
import { TenantConnectionProvider } from '@erp/nest-platform';

// The permission resolution layer: user → tenant roles → effective permissions
// (Server_Architecture §3.3). Tenant roles live in the database, never in Keycloak.
// Read under RLS through TenantConnectionProvider, so only the caller's tenant counts.
//
// shortcut: departmentId and employeeId are not filled in — they come from HR, which does
// not exist yet. Until then `self` and `department` scopes match nothing (fail closed).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class PermissionService {
  constructor(@Inject(TenantConnectionProvider) private readonly db: TenantConnectionProvider) {}

  /** The caller's own permissions. As with /entitlement, the envelope's permissions are ignored. */
  async forCaller(ctx: ErpContext): Promise<UserPermissions> {
    const userId = ctx.subject.userId;
    // user_role.user_id is a Keycloak sub (uuid); anything else (a system principal) holds no roles.
    if (!UUID.test(userId)) return { permissions: [], scopes: {} };
    const rows = await this.db.run(ctx, async (c) => (await c.query(`
      SELECT rp.permission,
             (ARRAY['self', 'department', 'tenant'])[max(CASE ur.scope WHEN 'tenant' THEN 3 WHEN 'department' THEN 2 ELSE 1 END)] AS scope
      FROM platform.user_role ur
      JOIN platform.role_permission rp ON rp.tenant_id = ur.tenant_id AND rp.role_id = ur.role_id
      WHERE ur.user_id = $1
      GROUP BY rp.permission ORDER BY rp.permission`, [userId])).rows);
    return { permissions: rows.map((r) => r.permission), scopes: Object.fromEntries(rows.map((r) => [r.permission, r.scope])) };
  }
}
