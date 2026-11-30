import type { AccessApi, ErpContext } from '@erp/contracts';
import { requirePlatformRole } from '../../../shared/platform-role';
import type { TenantTx } from '../../../shared/tenant-tx';
import type { Tenant, TenantRepository } from './tenant.repository';
import type { Tenants } from './tenants';

export type CreateTenant = (ctx: ErpContext, name: string) => Promise<Tenant>;
export const CREATE_TENANT = Symbol('CREATE_TENANT');

/**
 * Spec §6: the tenant row and its default roles commit together or not at all — access seeds
 * them on the same transaction. Only a super-admin creates tenants.
 */
export const createTenant = (
  tenantTx: TenantTx, repo: TenantRepository, access: AccessApi, tenants: Tenants,
  newId: () => string = () => crypto.randomUUID(),
): CreateTenant => async (ctx, name) => {
  requirePlatformRole(ctx, ['super-admin']);
  const id = newId();
  await tenantTx.runForNewTenant(ctx, id, async (tx) => {
    await repo.insert(tx, id, name);
    await access.onTenantCreated(id, tx);
  });
  return tenants.get({ ...ctx, platform: { ...ctx.platform!, actingOnTenantId: id } });
};
