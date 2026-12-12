import type { AccessApi, ErpContext, IsolationMode } from '@erp/contracts';
import { requirePlatformRole } from '../../../shared/platform-role';
import type { TenantTx } from '../../../shared/tenant-tx';
import type { Tenant, TenantRepository } from './tenant.repository';
import type { Tenants } from './tenants';

export type CreateTenant = (ctx: ErpContext, name: string, isolationMode?: IsolationMode) => Promise<Tenant>;
export const CREATE_TENANT = Symbol('CREATE_TENANT');

/**
 * Spec §6: the tenant row and its default roles commit together or not at all — access seeds
 * them on the same transaction. Only a super-admin creates tenants. dbNameFor comes from the wiring
 * (`@erp/nest-platform`, which the application layer may not import).
 * A dedicated tenant gets only its central row, 'provisioning': its roles go into its own
 * database, which the provisioning command creates and fills.
 */
export const createTenant = (
  tenantTx: TenantTx, repo: TenantRepository, access: AccessApi, tenants: Tenants, dbNameFor: (tenantId: string) => string,
  newId: () => string = () => crypto.randomUUID(),
): CreateTenant => async (ctx, name, isolationMode = 'shared') => {
  requirePlatformRole(ctx, ['super-admin']);
  const id = newId();
  await tenantTx.runForNewTenant(ctx, id, async (tx) => {
    if (isolationMode === 'dedicated') return repo.insert(tx, id, name, { server: 'main', dbName: dbNameFor(id) });
    await repo.insert(tx, id, name);
    await access.onTenantCreated(id, tx);
  });
  return tenants.get({ ...ctx, platform: { ...ctx.platform!, actingOnTenantId: id } });
};
