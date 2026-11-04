import { applyDecorators, type CanActivate, type ExecutionContext, ForbiddenException, Inject, Injectable, Logger, Optional, SetMetadata, UseGuards } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type ApiError, type ErpContext, type ErrorCode, FEATURE_PATTERN, PERMISSION_PATTERN } from '@erp/contracts';
import { currentContext } from './context';

// The service-level checks (Server_Architecture §4.2 steps 2–3): the gateway already
// resolved everything; the service checks again from the signed envelope — never from
// Redis, never assumed. Anything missing denies.
//
// One guard for both decorators, so the order is fixed rather than decorator-dependent:
//   context → tenant → permission → tenant status → feature.
// Permission comes before feature on purpose (Documentation §10): a user without the
// permission must get PERMISSION_DENIED and not learn the feature exists — telling a
// junior employee "upgrade to see salaries" is wrong on both counts. Only a user who
// holds the permission sees FEATURE_NOT_ENTITLED, the upgrade prompt.
//
// shortcut: a platform user acting on a tenant (actingOnTenantId) is denied here; admin
// access to module data comes with the first module that needs it.

/**
 * Where permission denials are recorded (Documentation §10: log denials, not only
 * successes). A service provides it under ACCESS_AUDIT; without one, denials are only
 * logged. It is awaited, so the record exists before the 403 leaves.
 */
export interface AccessAudit {
  permissionDenied(ctx: ErpContext, permission: string): Promise<void>;
}
export const ACCESS_AUDIT = Symbol('ACCESS_AUDIT');

const FEATURE = 'erp:require-feature';
const PERMISSION = 'erp:require-permission';
const reflector = new Reflector(); // stateless: reads decorator metadata, needs no DI

const deny = (code: ErrorCode, message: string) => new ForbiddenException({ error: { code, message } } satisfies ApiError);

@Injectable()
class AccessGuard implements CanActivate {
  private readonly log = new Logger('Access');

  constructor(@Optional() @Inject(ACCESS_AUDIT) private readonly audit?: AccessAudit) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const feature = reflector.getAllAndOverride<string | undefined>(FEATURE, targets);
    const permission = reflector.getAllAndOverride<string | undefined>(PERMISSION, targets);

    let ctx;
    try {
      ctx = currentContext();
    } catch {
      throw deny('CONTEXT_INVALID', 'no context'); // the middleware did not run on this route
    }
    const tenant = ctx.tenant;
    if (!tenant) {
      throw deny(permission ? 'PERMISSION_DENIED' : 'FEATURE_NOT_ENTITLED', 'requires a tenant context');
    }
    if (permission && !tenant.permissions.includes(permission)) {
      this.log.warn(JSON.stringify({
        event: 'permission_denied', requestId: ctx.requestId, tenantId: tenant.tenantId, userId: ctx.subject.userId, permission,
      }));
      // A failed audit write must not turn a deny into a 500, nor into an allow.
      await this.audit?.permissionDenied(ctx, permission).catch((e: Error) => this.log.error(`denial not recorded: ${e.message}`));
      throw deny('PERMISSION_DENIED', `requires ${permission}`); // checks the permission, never a role
    }
    if (feature) {
      // Defense in depth for the gateway's status check; its allowlist (billing, export,
      // logout) is never feature-gated, so it is unaffected.
      if (tenant.status !== 'active') throw deny('TENANT_INACTIVE', `tenant is ${tenant.status}`);
      if (!tenant.features.includes(feature)) throw deny('FEATURE_NOT_ENTITLED', `${feature} is not in this tenant's pack`);
    }
    return true;
  }
}

/** `@RequireFeature('hr.employee')` on a controller or handler. A malformed code fails at startup. */
export function RequireFeature(feature: string) {
  if (!FEATURE_PATTERN.test(feature)) throw new Error(`RequireFeature: '${feature}' is not module.feature`);
  return applyDecorators(SetMetadata(FEATURE, feature), UseGuards(AccessGuard));
}

/** `@RequirePermission('hr.employee.read')` on a controller or handler. A malformed name fails at startup. */
export function RequirePermission(permission: string) {
  if (!PERMISSION_PATTERN.test(permission)) throw new Error(`RequirePermission: '${permission}' is not module.resource.action`);
  return applyDecorators(SetMetadata(PERMISSION, permission), UseGuards(AccessGuard));
}
