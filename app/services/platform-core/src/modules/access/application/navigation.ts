import type { CatalogApi, ErpContext, Navigation } from '@erp/contracts';
import { apiError } from '../../../shared/errors';
import { composeMenu } from '../domain/navigation';

/** The caller's menu: the catalog's items against the envelope's entitlement and permissions. */
export type CallerNavigation = (ctx: ErpContext) => Promise<Navigation>;
export const CALLER_NAVIGATION = Symbol('CALLER_NAVIGATION');

export const callerNavigation = (catalog: CatalogApi): CallerNavigation => async (ctx) => {
  const tenant = ctx.tenant;
  if (!tenant) throw apiError(403, 'PERMISSION_DENIED', 'the tenant menu needs a tenant context');
  return composeMenu(await catalog.navigationItems(), tenant.features, tenant.permissions);
};
