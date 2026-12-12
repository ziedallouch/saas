import type { ErpContext, TenancyApi, TxHandle } from '@erp/contracts';
import type { CacheBuster } from '../../../shared/cache-buster';
import { apiError } from '../../../shared/errors';
import { requirePlatformRole } from '../../../shared/platform-role';
import type { TenantTx } from '../../../shared/tenant-tx';
import { isSellable } from '../domain/pack';
import { prorate } from '../domain/prorate';
import { assertSameTerms, periodLength, type Subscription } from '../domain/subscription';
import { asConflict } from './conflict';
import type { SubscriptionRepository } from './subscription.repository';

// Subscriptions are central rows: every read and write goes through TenantTx.runCentral (the shared
// database, whatever the tenant's isolation mode), under RLS, and staff
// access lands in admin_access_log.
//
// shortcut: commercial changes are super-admin only (§11b). Tenant self-service needs
// tenant-admin in the context envelope, which carries no platform role for tenant users yet.

export interface Subscriptions {
  get(ctx: ErpContext): Promise<Subscription>;
  subscribe(ctx: ErpContext, packVersionId: string): Promise<Subscription>;
  /** Upgrade or downgrade, at once, prorated for the rest of the current period. */
  change(ctx: ErpContext, packVersionId: string): Promise<Subscription & { proration: string }>;
}
export const SUBSCRIPTIONS = Symbol('SUBSCRIPTIONS');

export function subscriptions(tenantTx: TenantTx, repo: SubscriptionRepository, tenancy: TenancyApi, cache: CacheBuster): Subscriptions {
  /** provisioning: only the signup's first subscription, before the tenant's database exists. */
  async function requireActiveTenant(tx: TxHandle, allowProvisioning = false) {
    const t = await tenancy.state(tx);
    if (t?.status !== 'active' && !(allowProvisioning && t?.status === 'provisioning')) throw apiError(409, 'CONFLICT', `tenant is ${t?.status ?? 'unknown'}`);
  }

  async function sellable(tx: TxHandle, id: string) {
    const v = await repo.version(tx, id);
    if (!v || !isSellable(v, v.latestPublished)) throw apiError(409, 'CONFLICT', 'not the latest published version of its pack');
    return v;
  }

  return {
    async get(ctx) {
      const row = await tenantTx.runCentral(ctx, (tx) => repo.current(tx));
      if (!row) throw apiError(404, 'NOT_FOUND', 'no subscription');
      return row;
    },

    async subscribe(ctx, packVersionId) {
      requirePlatformRole(ctx, ['super-admin']);
      const out = await tenantTx.runCentral(ctx, async (tx) => {
        await requireActiveTenant(tx, true);
        const v = await sellable(tx, packVersionId);
        const id = await repo.insert(tx, packVersionId, periodLength(v.billingCycle));
        if (!id) throw apiError(409, 'CONFLICT', 'tenant already has a subscription; change it instead');
        await repo.record(tx, { subscriptionId: id, from: null, to: packVersionId, proration: '0.00', currency: v.currency, actorId: ctx.subject.userId });
        return (await repo.current(tx))!;
      });
      await cache.bust(ctx);
      return out;
    },

    async change(ctx, packVersionId) {
      requirePlatformRole(ctx, ['super-admin']);
      const out = await tenantTx.runCentral(ctx, async (tx) => {
        await requireActiveTenant(tx);
        // Locked: two concurrent changes must not both prorate from the same old version.
        const s = await repo.lockCurrent(tx);
        if (!s) throw apiError(404, 'NOT_FOUND', 'no subscription; subscribe first');
        if (s.packVersionId === packVersionId) throw apiError(409, 'CONFLICT', 'already on this pack version');
        const v = await sellable(tx, packVersionId);
        asConflict(() => assertSameTerms(s, v));
        const proration = prorate(s.price, v.price, s.currentPeriodStart, s.currentPeriodEnd, s.now);
        await repo.setPackVersion(tx, s.id, packVersionId);
        await repo.record(tx, { subscriptionId: s.id, from: s.packVersionId, to: packVersionId, proration, currency: v.currency, actorId: ctx.subject.userId });
        return { ...(await repo.current(tx))!, proration };
      });
      await cache.bust(ctx);
      return out;
    },
  };
}
