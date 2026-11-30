import type { ErpContext, UserPermissions } from '@erp/contracts';
import type { TenantTx } from '../../../shared/tenant-tx';
import { effectiveScopes, holdsRoles } from '../domain/permissions';
import type { RoleRepository } from './role.repository';

/** The caller's own permissions, read under RLS. As with /entitlement, the envelope's permissions are ignored. */
export type CallerPermissions = (ctx: ErpContext) => Promise<UserPermissions>;
export const CALLER_PERMISSIONS = Symbol('CALLER_PERMISSIONS');

export const callerPermissions = (tenantTx: TenantTx, repo: RoleRepository): CallerPermissions => async (ctx) => {
  const userId = ctx.subject.userId;
  if (!holdsRoles(userId)) return { permissions: [], scopes: {} };
  return effectiveScopes(await tenantTx.run(ctx, (tx) => repo.grants(tx, userId)));
};
