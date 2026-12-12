import type { CommerceApi, ErpContext, IsolationMode, SubscriptionView } from '@erp/contracts';
import { apiError, AppError } from '../../../shared/errors';
import { requirePlatformRole } from '../../../shared/platform-role';
import type { TenantTx } from '../../../shared/tenant-tx';
import type { CreateTenant } from './create-tenant';
import type { IdentityProvider, TenantAdminRef } from './identity-provider';
import type { Tenant, TenantRepository } from './tenant.repository';
import type { Tenants } from './tenants';

export interface Provisioning {
  /** admin is null for a dedicated tenant: its database does not exist yet; /admin-user follows provisioning. */
  provision(ctx: ErpContext, name: string, packVersionId: string, adminEmail: string | undefined, isolationMode?: IsolationMode):
    Promise<{ tenant: Tenant; subscription: SubscriptionView; admin: TenantAdminRef | null }>;
  provisionAdmin(ctx: ErpContext, email: string): Promise<TenantAdminRef>;
}
export const PROVISIONING = Symbol('PROVISIONING');

/** idp is null when Keycloak is not configured: provisioning then answers 503, the rest works. */
export function provisioning(
  createTenant: CreateTenant, tenants: Tenants, commerce: CommerceApi, idp: IdentityProvider | null, tenantTx: TenantTx, repo: TenantRepository,
): Provisioning {
  const requireIdp = (): IdentityProvider => {
    if (!idp) throw apiError(503, 'UNAVAILABLE', 'identity provider not configured (ERP_KEYCLOAK_URL)');
    return idp;
  };
  /** The admin's tenant_user row, so the users list shows them; idempotent like the Keycloak step. */
  const recordAdmin = (target: ErpContext, admin: TenantAdminRef) => tenantTx.run(target, (tx) =>
    repo.insertUser(tx, { id: admin.userId, email: admin.username, firstName: admin.username.split('@')[0], lastName: '' }));

  return {
    /**
     * Signup orchestration: tenant (with its default roles) → initial subscription → Keycloak
     * group + first tenant-admin (and its tenant_user row). Three steps, no shared transaction: a failed step names the
     * tenant already created, and is retried with POST /admin/tenants/:id/subscription or
     * /admin-user — neither does anything twice.
     */
    async provision(ctx, name, packVersionId, adminEmail, isolationMode = 'shared') {
      requirePlatformRole(ctx, ['super-admin']);
      const idp = requireIdp();
      if (isolationMode === 'shared' && !adminEmail) throw apiError(400, 'INVALID_REQUEST', 'adminEmail is required for a shared tenant');
      const tenant = await createTenant(ctx, name, isolationMode);
      const target = { ...ctx, platform: { ...ctx.platform!, actingOnTenantId: tenant.id } };
      const step = async <T>(what: string, fn: () => Promise<T>) => {
        try { return await fn(); } catch (e) {
          if (!(e instanceof AppError)) throw e;
          throw apiError(e.status, e.code, `tenant ${tenant.id} created; ${what} failed: ${e.message}`);
        }
      };
      const subscription = await step('subscription', () => commerce.subscribe(target, packVersionId));
      if (isolationMode === 'dedicated') return { tenant, subscription, admin: null };
      const admin = await step('tenant-admin user', () => idp.provisionTenantAdmin(tenant.id, adminEmail!));
      await step('tenant-admin row', () => recordAdmin(target, admin));
      return { tenant, subscription, admin };
    },

    /** The tenant's Keycloak group and its first tenant-admin; idempotent. */
    async provisionAdmin(ctx, email) {
      requirePlatformRole(ctx, ['super-admin']);
      const idp = requireIdp();
      const t = await tenants.get(ctx);
      if (t.status !== 'active') throw apiError(409, 'CONFLICT', `tenant is ${t.status}`);
      const admin = await idp.provisionTenantAdmin(t.id, email);
      await recordAdmin(ctx, admin);
      return admin;
    },
  };
}
