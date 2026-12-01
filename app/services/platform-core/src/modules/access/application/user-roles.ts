import type { ErpContext, RoleAssignment, Scope } from '@erp/contracts';
import type { CacheBuster } from '../../../shared/cache-buster';
import { apiError } from '../../../shared/errors';
import type { TenantTx } from '../../../shared/tenant-tx';
import type { RoleRepository } from './role.repository';

export interface UserRoles {
  /** Replaces the user's roles; returns them ordered by role name. Their cached permissions are busted after commit. */
  set(ctx: ErpContext, userId: string, roles: { roleId: string; scope: Scope }[]): Promise<Omit<RoleAssignment, 'userId'>[]>;
}
export const USER_ROLES = Symbol('USER_ROLES');

export function userRoles(tenantTx: TenantTx, repo: RoleRepository, cache: CacheBuster): UserRoles {
  return {
    async set(ctx, userId, roles) {
      // Same check as requireTenantAdmin in roles.ts.
      if (!ctx.tenant?.admin) throw apiError(403, 'PERMISSION_DENIED', 'requires tenant-admin');
      const out = await tenantTx.run(ctx, async (tx) => {
        if (!(await repo.userExists(tx, userId))) throw apiError(404, 'NOT_FOUND', 'user not found');
        // The composite FK and RLS make another tenant's role id a foreign-key violation.
        await repo.setUserRoles(tx, userId, roles).catch((e: { code?: string }) => {
          throw e.code === '23503' ? apiError(404, 'NOT_FOUND', 'role not found') : e;
        });
        return (await repo.assignments(tx)).filter((a) => a.userId === userId);
      });
      await cache.bustPermissions(ctx, [userId]);
      return out.map(({ roleId, roleName, scope }) => ({ roleId, roleName, scope }));
    },
  };
}
