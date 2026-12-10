import type { AccessApi, CatalogApi } from '@erp/contracts';
import type { RoleRepository } from './role.repository';

/**
 * Every module's default roles go into a new tenant, on the transaction that creates it (spec §6),
 * entitled or not: the pack gates features, not roles — the same reason soft-lock keeps roles.
 * The templates are global (no RLS); catalog reads them on that same connection, so no second
 * pool connection is checked out while the tenant transaction is held.
 */
export const accessApi = (catalog: CatalogApi, repo: RoleRepository): AccessApi => ({
  async onTenantCreated(tenantId, tx) {
    await repo.seedSystemRoles(tx, tenantId, await catalog.systemRoles(tx));
  },
  assignments: (tx) => repo.assignments(tx),
  permissionHolders: (permission, tx) => repo.holders(tx, permission),
  roles: async (tx) => (await repo.list(tx)).map(({ id, name, permissions }) => ({ id, name, permissions })),
  disabled: (userIds, tx) => repo.disabled(tx, userIds),
});
