import type { AccessApi, ErpContext, RoleAssignment, Scope } from '@erp/contracts';
import type { CacheBuster } from '../../../shared/cache-buster';
import { apiError } from '../../../shared/errors';
import type { TenantTx } from '../../../shared/tenant-tx';
import type { IdentityProvider, NewTenantUser } from './identity-provider';
import type { TenantRepository, TenantUser, TenantUserStatus } from './tenant.repository';

// The tenant's users (tenant users design): Keycloak holds the login, platform.tenant_user the
// membership, under RLS — another tenant's user id is simply not found. Roles are read from
// access through AccessApi; assigning them is access's job.

export interface TenantUserView extends TenantUser { roles: { roleId: string; roleName: string; scope: Scope }[] }

export interface TenantUsers {
  /** Ordered by last then first name, each with their roles ordered by role name. */
  list(ctx: ErpContext): Promise<TenantUserView[]>;
  create(ctx: ErpContext, u: NewTenantUser): Promise<TenantUserView>;
  /** Keycloak first, then the row; the user's cached permissions are busted after commit. */
  setStatus(ctx: ErpContext, id: string, status: TenantUserStatus): Promise<TenantUserView>;
}
export const TENANT_USERS = Symbol('TENANT_USERS');

/** tenant-admin administers the account (Documentation §10); same check as access's roles. */
function requireTenantAdmin(ctx: ErpContext) {
  if (!ctx.tenant?.admin) throw apiError(403, 'PERMISSION_DENIED', 'requires tenant-admin');
}

const withRoles = (u: TenantUser, all: RoleAssignment[]): TenantUserView => ({
  ...u,
  roles: all.filter((a) => a.userId === u.id).map(({ roleId, roleName, scope }) => ({ roleId, roleName, scope })),
});

/** Where a failed compensation is reported (Nest Logger in the module), so an operator can find the orphan. */
export interface ErrorLog { error(message: string): void }

/** idp is null when Keycloak is not configured: changes answer 503, the list still works. */
export function tenantUsers(
  tenantTx: TenantTx, repo: TenantRepository, idp: IdentityProvider | null, access: AccessApi, cache: CacheBuster, log: ErrorLog,
): TenantUsers {
  const requireIdp = (): IdentityProvider => {
    if (!idp) throw apiError(503, 'UNAVAILABLE', 'identity provider not configured (ERP_KEYCLOAK_URL)');
    return idp;
  };

  return {
    list(ctx) {
      requireTenantAdmin(ctx);
      return tenantTx.run(ctx, async (tx) => {
        const [users, all] = [await repo.users(tx), await access.assignments(tx)];
        return users.map((u) => withRoles(u, all));
      });
    },

    async create(ctx, u) {
      requireTenantAdmin(ctx);
      const idp = requireIdp();
      const tenantId = ctx.tenant!.tenantId;
      const id = await idp.createTenantUser(tenantId, u);
      try {
        return await tenantTx.run(ctx, async (tx) => {
          const { email, firstName, lastName } = u;
          if (!(await repo.insertUser(tx, { id, email, firstName, lastName }))) {
            throw apiError(409, 'CONFLICT', `a user with email ${email} already exists`);
          }
          return withRoles((await repo.user(tx, id))!, []);
        });
      } catch (e) {
        // A Keycloak user without our row would sign in to the tenant unseen: disable it.
        // If that fails too, the caller still gets the original error; the orphan is logged.
        await idp.setUserEnabled(id, false).catch((d: Error) => log.error(
          `orphan Keycloak user ${id} in tenant ${tenantId} is still enabled: row insert failed (${(e as Error).message}), disable failed (${d.message})`));
        throw e;
      }
    },

    async setStatus(ctx, id, status) {
      requireTenantAdmin(ctx);
      // The tenant has one admin; disabling yourself would lock it out.
      if (id === ctx.subject.userId) throw apiError(409, 'CONFLICT', 'you cannot change your own status');
      const idp = requireIdp();
      // Not held across the Keycloak call: an HTTP round trip must not pin a pool connection.
      if (!(await tenantTx.run(ctx, (tx) => repo.user(tx, id)))) throw apiError(404, 'NOT_FOUND', 'user not found');
      await idp.setUserEnabled(id, status === 'active');
      const out = await tenantTx.run(ctx, async (tx) => withRoles(await repo.setUserStatus(tx, id, status), await access.assignments(tx)));
      await cache.bustPermissions(ctx, [id]);
      return out;
    },
  };
}
