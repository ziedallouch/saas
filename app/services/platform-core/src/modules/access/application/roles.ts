import type { CatalogApi, ErpContext, TxHandle } from '@erp/contracts';
import type { CacheBuster } from '../../../shared/cache-buster';
import { apiError } from '../../../shared/errors';
import type { TenantTx } from '../../../shared/tenant-tx';
import { isChangeable, type Role, ungrantable } from '../domain/role';
import type { RoleRepository } from './role.repository';

// Tenant custom roles (Documentation §10). Roles live in the database, never in Keycloak.
// All access under RLS, so a role id from another tenant is simply not found.
//
export interface Roles {
  list(ctx: ErpContext): Promise<Role[]>;
  /** Every active permission in the catalog: what the Roles editor may offer. */
  grantable(ctx: ErpContext): Promise<string[]>;
  create(ctx: ErpContext, name: string, permissions: string[]): Promise<Role>;
  /** Replaces name and permissions. Members' cached permissions are busted after commit. */
  update(ctx: ErpContext, id: string, name: string, permissions: string[]): Promise<Role>;
  remove(ctx: ErpContext, id: string): Promise<void>;
}
export const ROLES = Symbol('ROLES');

/** tenant-admin administers the account; it grants no module permission (§10). */
function requireTenantAdmin(ctx: ErpContext) {
  if (!ctx.tenant?.admin) throw apiError(403, 'PERMISSION_DENIED', 'requires tenant-admin');
}

const duplicate = () => apiError(409, 'CONFLICT', 'a role with this name already exists');

export function roles(tenantTx: TenantTx, repo: RoleRepository, catalog: CatalogApi, cache: CacheBuster): Roles {
  // Called before tenantTx.run: the catalog reads from the same erp_app pool, and checking out a
  // second connection while holding one deadlocks the pool once every connection waits on another.
  async function requested(permissions: string[]) {
    const wanted = [...new Set(permissions)];
    return { wanted, active: await catalog.activePermissions(wanted) };
  }

  /** Inside the transaction, at the old check's place, so the error order stays 404, 409, then 400. */
  async function grant(tx: TxHandle, id: string, { wanted, active }: { wanted: string[]; active: string[] }) {
    const unknown = ungrantable(wanted, active);
    if (unknown.length) throw apiError(400, 'INVALID_REQUEST', `unknown or deprecated permissions: ${unknown.join(', ')}`);
    await repo.addPermissions(tx, id, wanted);
  }

  /** Locks a custom role for this transaction and returns the users holding it. */
  async function lockCustom(tx: TxHandle, id: string) {
    const role = await repo.lock(tx, id);
    if (!role) throw apiError(404, 'NOT_FOUND', 'role not found');
    if (!isChangeable(role)) throw apiError(409, 'CONFLICT', 'system roles cannot be changed');
    return repo.members(tx, id);
  }

  return {
    list(ctx) {
      requireTenantAdmin(ctx);
      return tenantTx.run(ctx, (tx) => repo.list(tx));
    },

    grantable(ctx) {
      requireTenantAdmin(ctx);
      return catalog.activePermissions();
    },

    async create(ctx, name, permissions) {
      requireTenantAdmin(ctx);
      const req = await requested(permissions);
      return tenantTx.run(ctx, async (tx) => {
        const id = await repo.insert(tx, name);
        if (!id) throw duplicate();
        await grant(tx, id, req);
        return repo.get(tx, id);
      });
    },

    async update(ctx, id, name, permissions) {
      requireTenantAdmin(ctx);
      const req = await requested(permissions);
      const { role, members } = await tenantTx.run(ctx, async (tx) => {
        const members = await lockCustom(tx, id);
        if (!(await repo.rename(tx, id, name))) throw duplicate();
        await repo.clearPermissions(tx, id);
        await grant(tx, id, req);
        return { role: await repo.get(tx, id), members };
      });
      await cache.bustPermissions(ctx, members);
      return role;
    },

    async remove(ctx, id) {
      requireTenantAdmin(ctx);
      const members = await tenantTx.run(ctx, async (tx) => {
        const members = await lockCustom(tx, id);
        await repo.remove(tx, id);
        return members;
      });
      await cache.bustPermissions(ctx, members);
    },
  };
}
