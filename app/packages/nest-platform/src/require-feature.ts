import { type CanActivate, ForbiddenException, UseGuards } from '@nestjs/common';
import { type ApiError, type ErrorCode, FEATURE_PATTERN } from '@erp/contracts';
import { currentContext } from './context';

// The service-level re-check (Server_Architecture §4.2 step 2): the gateway already decided,
// the service checks again from the signed envelope — never from Redis, never assumed.
// Anything missing denies: no context, a platform context (no tenant features), an
// inactive tenant, or a feature not in ctx.tenant.features.
//
// shortcut: a platform user acting on a tenant (actingOnTenantId) is denied on feature
// routes; admin access to module data comes with the first module that needs it.

const deny = (code: ErrorCode, message: string) => new ForbiddenException({ error: { code, message } } satisfies ApiError);

class FeatureGuard implements CanActivate {
  constructor(private readonly feature: string) {}

  canActivate(): boolean {
    let tenant;
    try {
      tenant = currentContext().tenant;
    } catch {
      throw deny('CONTEXT_INVALID', 'no context'); // the middleware did not run on this route
    }
    if (!tenant) throw deny('FEATURE_NOT_ENTITLED', `${this.feature} requires a tenant context`);
    // Defense in depth for the gateway's status check; the gateway's allowlist (billing,
    // export, logout) is never feature-gated, so it is unaffected.
    if (tenant.status !== 'active') throw deny('TENANT_INACTIVE', `tenant is ${tenant.status}`);
    // FEATURE_NOT_ENTITLED, never PERMISSION_DENIED: the portal shows an upgrade prompt for it.
    if (!tenant.features.includes(this.feature)) throw deny('FEATURE_NOT_ENTITLED', `${this.feature} is not in this tenant's pack`);
    return true;
  }
}

/** `@RequireFeature('hr.employee')` on a controller or handler. A malformed code fails at startup. */
export function RequireFeature(feature: string) {
  if (!FEATURE_PATTERN.test(feature)) throw new Error(`RequireFeature: '${feature}' is not module.feature`);
  return UseGuards(new FeatureGuard(feature));
}
