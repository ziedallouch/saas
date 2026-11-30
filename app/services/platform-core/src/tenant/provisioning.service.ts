import { HttpException, Inject, Injectable, Optional } from '@nestjs/common';
import type { ErpContext, ErrorCode } from '@erp/contracts';
import { apiError } from '../shared/errors';
import { type Subscription, SubscriptionService } from '../subscription/subscription.service';
import { KeycloakAdmin, type TenantAdminRef } from './keycloak-admin';
import { requirePlatformRole } from '../shared/platform-role';
import { type Tenant, TenantService } from './tenant.service';

@Injectable()
export class ProvisioningService {
  constructor(
    @Inject(TenantService) private readonly tenants: TenantService,
    @Inject(SubscriptionService) private readonly subscriptions: SubscriptionService,
    // null when ERP_KEYCLOAK_URL is unset: provisioning then answers 503, the rest works.
    @Optional() @Inject(KeycloakAdmin) private readonly idp: KeycloakAdmin | null,
  ) {}

  /**
   * Signup orchestration: tenant (with its default roles) → initial subscription → Keycloak
   * group + first tenant-admin. Three steps, no shared transaction: a failed step names the
   * tenant already created, and is retried with POST /admin/tenants/:id/subscription or
   * /admin-user — neither does anything twice.
   */
  async provision(ctx: ErpContext, name: string, packVersionId: string, adminEmail: string):
      Promise<{ tenant: Tenant; subscription: Subscription; admin: TenantAdminRef }> {
    requirePlatformRole(ctx, ['super-admin']);
    const idp = this.requireIdp();
    const tenant = await this.tenants.create(ctx, name);
    const target = { ...ctx, platform: { ...ctx.platform!, actingOnTenantId: tenant.id } };
    const step = async <T>(what: string, fn: () => Promise<T>) => {
      try { return await fn(); } catch (e) {
        if (!(e instanceof HttpException)) throw e;
        const { error } = e.getResponse() as { error: { code: ErrorCode; message: string } };
        throw apiError(e.getStatus(), error.code, `tenant ${tenant.id} created; ${what} failed: ${error.message}`);
      }
    };
    const subscription = await step('subscription', () => this.subscriptions.subscribe(target, packVersionId));
    const admin = await step('tenant-admin user', () => idp.provisionTenantAdmin(tenant.id, adminEmail));
    return { tenant, subscription, admin };
  }

  /** The tenant's Keycloak group and its first tenant-admin; idempotent. */
  async provisionAdmin(ctx: ErpContext, email: string): Promise<TenantAdminRef> {
    requirePlatformRole(ctx, ['super-admin']);
    const idp = this.requireIdp();
    const t = await this.tenants.get(ctx);
    if (t.status !== 'active') throw apiError(409, 'CONFLICT', `tenant is ${t.status}`);
    return idp.provisionTenantAdmin(t.id, email);
  }

  private requireIdp(): KeycloakAdmin {
    if (!this.idp) throw apiError(503, 'UNAVAILABLE', 'identity provider not configured (ERP_KEYCLOAK_URL)');
    return this.idp;
  }
}
