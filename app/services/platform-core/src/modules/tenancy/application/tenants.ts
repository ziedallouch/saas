import type { ErpContext, TenantStatus } from '@erp/contracts';
import type { CacheBuster } from '../../../shared/cache-buster';
import { apiError } from '../../../shared/errors';
import { requirePlatformRole } from '../../../shared/platform-role';
import type { TenantTx } from '../../../shared/tenant-tx';
import { canTransition, rolesFor } from '../domain/lifecycle';
import type { Tenant, TenantRepository } from './tenant.repository';

export interface Tenants {
  /** The context's own tenant, or the admin target. RLS returns exactly that row. */
  get(ctx: ErpContext): Promise<Tenant>;
  setStatus(ctx: ErpContext, to: TenantStatus): Promise<Tenant>;
}
export const TENANTS = Symbol('TENANTS');

export function tenants(tenantTx: TenantTx, repo: TenantRepository, cache: CacheBuster): Tenants {
  return {
    async get(ctx) {
      const row = await tenantTx.runCentral(ctx, (tx) => repo.get(tx));
      if (!row) throw apiError(404, 'NOT_FOUND', 'tenant not found');
      return row;
    },

    async setStatus(ctx, to) {
      const out = await tenantTx.runCentral(ctx, async (tx) => {
        const from = await repo.lockStatus(tx);
        requirePlatformRole(ctx, rolesFor(from, to));
        if (!canTransition(from, to)) throw apiError(409, 'CONFLICT', `cannot go from ${from} to ${to}`);
        return repo.setStatus(tx, to);
      });
      await cache.bust(ctx); // status is part of the cached entitlement
      return out;
    },
  };
}
