import { Inject, Injectable, Logger } from '@nestjs/common';
import { entitlementKey, type ErpContext, permissionsKey } from '@erp/contracts';
import Redis from 'ioredis';
import type { CacheBuster } from '../cache-buster';

// Busts the gateway's cached entitlement when something in it changes: subscription, or
// tenant status (Task_Plan decisions: event-driven bust, TTL is the safety net).
//
// shortcut: a direct DEL, not an event — there is no broker yet (Q10). When
// "event publishing for tenant/subscription lifecycle changes" lands, publish
// subscription.changed here and move the DEL into its consumer.

/** Fails fast when Redis is down rather than queueing until it returns; same options as the gateway's. */
export const createRedis = (url: string) =>
  new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 1000 });

@Injectable()
export class EntitlementCache implements CacheBuster {
  private readonly log = new Logger(EntitlementCache.name);

  constructor(@Inject(Redis) private readonly redis: Redis) {}

  /**
   * Call after the change has committed, never inside its transaction: a gateway miss
   * between the DEL and the COMMIT would re-cache the old state for a full TTL.
   * Never throws — the change is already committed; a failed bust costs at most one TTL.
   */
  async bust(ctx: ErpContext): Promise<void> {
    // The same tenant TenantConnectionProvider.run() acted on.
    const tenantId = ctx.tenant?.tenantId ?? ctx.platform?.actingOnTenantId;
    if (!tenantId) return;
    await this.redis.del(entitlementKey(tenantId)).catch((e: Error) =>
      this.log.warn(`entitlement bust failed for ${tenantId}, stale for up to one TTL: ${e.message}`));
  }

  /** Same rules, for the per-user permission keys of everyone a role change touched. */
  async bustPermissions(ctx: ErpContext, userIds: string[]): Promise<void> {
    const tenantId = ctx.tenant?.tenantId ?? ctx.platform?.actingOnTenantId;
    if (!tenantId || !userIds.length) return;
    await this.redis.del(...userIds.map((u) => permissionsKey(tenantId, u))).catch((e: Error) =>
      this.log.warn(`permission bust failed for ${tenantId}, stale for up to one TTL: ${e.message}`));
  }
}
