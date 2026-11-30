import type { ErpContext, PeopleDirectory, UserPermissions } from '@erp/contracts';
import type { TenantTx } from '../../../shared/tenant-tx';
import { effectiveScopes, holdsRoles } from '../domain/permissions';
import type { RoleRepository } from './role.repository';

/** The caller's own permissions, read under RLS. As with /entitlement, the envelope's permissions are ignored. */
export type CallerPermissions = (ctx: ErpContext) => Promise<UserPermissions>;
export const CALLER_PERMISSIONS = Symbol('CALLER_PERMISSIONS');

/**
 * `people` (HR, through PEOPLE_DIRECTORY) is optional: absent, or no active employee for this login,
 * leaves employeeId/departmentId out and the self/department scopes match nothing. Read on the same
 * tenant transaction as the grants: a second checkout would throw.
 */
export const callerPermissions = (tenantTx: TenantTx, repo: RoleRepository, people?: PeopleDirectory): CallerPermissions => async (ctx) => {
  const userId = ctx.subject.userId;
  if (!holdsRoles(userId)) return { permissions: [], scopes: {} };
  return tenantTx.run(ctx, async (tx) => {
    const perms = effectiveScopes(await repo.grants(tx, userId));
    const who = await people?.whoIs(userId, tx);
    return who ? { ...perms, employeeId: who.employeeId, departmentId: who.departmentId } : perms;
  });
};
