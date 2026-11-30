import type { ErpContext } from '@erp/contracts';
import { currentContext } from '@erp/nest-platform';
import { apiError } from '../errors';

/** The context of an admin route on one tenant: platform staff acting on exactly the tenant in the path. */
export function adminFor(id: string): ErpContext {
  const ctx = currentContext();
  if (!ctx.platform || ctx.platform.actingOnTenantId !== id) {
    throw apiError(403, 'CONTEXT_INVALID', 'admin route requires actingOnTenantId matching the path');
  }
  return ctx;
}
