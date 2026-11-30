import type { ErpContext, PlatformRole } from '@erp/contracts';
import { apiError } from './errors';

export function requirePlatformRole(ctx: ErpContext, roles: PlatformRole[]) {
  if (!ctx.platform?.roles.some((r) => roles.includes(r))) {
    throw apiError(403, 'PERMISSION_DENIED', `requires one of: ${roles.join(', ')}`);
  }
}
