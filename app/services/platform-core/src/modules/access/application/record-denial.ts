import type { ErpContext } from '@erp/contracts';
import type { TenantTx } from '../../../shared/tenant-tx';
import type { RoleRepository } from './role.repository';

/**
 * Records permission denials in security_event (Documentation §10), under RLS for the denied
 * user's tenant. A platform context has no tenant to file it under; the guard's log line is
 * its record. Shaped as @erp/nest-platform's AccessAudit (provided under ACCESS_AUDIT).
 */
export const recordDenial = (tenantTx: TenantTx, repo: RoleRepository) => ({
  async permissionDenied(ctx: ErpContext, permission: string): Promise<void> {
    if (!ctx.tenant) return;
    await tenantTx.run(ctx, (tx) => repo.recordDenial(tx, ctx.subject.userId, ctx.requestId, permission));
  },
});
