import type { AccessApi, CatalogApi } from '@erp/contracts';
import type { RoleRepository } from './role.repository';

/**
 * Every module's default roles go into a new tenant, on the transaction that creates it (spec §6),
 * entitled or not: the pack gates features, not roles — the same reason soft-lock keeps roles.
 * The templates are global, so they are read from the catalog outside that transaction.
 */
export const accessApi = (catalog: CatalogApi, repo: RoleRepository): AccessApi => ({
  async onTenantCreated(tenantId, tx) {
    await repo.seedSystemRoles(tx, tenantId, await catalog.systemRoles());
  },
});
