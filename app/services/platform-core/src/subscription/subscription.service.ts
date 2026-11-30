import { Inject, Injectable } from '@nestjs/common';
import type { Entitlement, ErpContext } from '@erp/contracts';
import { TenantConnectionProvider } from '@erp/nest-platform';
import type { PoolClient } from 'pg';
import { EntitlementCache } from '../shared/entitlement-cache';
import { apiError } from '../shared/errors';
import { requirePlatformRole } from '../shared/platform-role';
import { prorate } from './prorate';

// Subscriptions are tenant data: every read and write goes through TenantConnectionProvider,
// under RLS, and staff access lands in admin_access_log.
//
// shortcut: commercial changes are super-admin only (§11b). Tenant self-service needs
// tenant-admin in the context envelope, which carries no platform role for tenant users yet.

export interface Subscription {
  id: string;
  status: string;
  pack: { code: string; version: number; versionId: string; price: string; currency: string; billingCycle: string };
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
}

const SELECT = `
  SELECT s.id, s.status, s.current_period_start AS "currentPeriodStart", s.current_period_end AS "currentPeriodEnd",
         json_build_object('code', p.code, 'version', v.version, 'versionId', v.id, 'price', v.price::text,
                           'currency', v.currency, 'billingCycle', v.billing_cycle) AS pack
  FROM platform.subscription s
  JOIN platform.pack_version v ON v.id = s.pack_version_id
  JOIN platform.pack p ON p.id = v.pack_id`;

@Injectable()
export class SubscriptionService {
  constructor(
    @Inject(TenantConnectionProvider) private readonly db: TenantConnectionProvider,
    @Inject(EntitlementCache) private readonly cache: EntitlementCache,
  ) {}

  async get(ctx: ErpContext): Promise<Subscription> {
    const row = await this.db.run(ctx, async (c) => (await c.query(SELECT)).rows[0]);
    if (!row) throw apiError(404, 'NOT_FOUND', 'no subscription');
    return row;
  }

  /**
   * What the gateway caches on a Redis miss. Read from the database only: the caller's
   * envelope is the gateway's bootstrap one, so its features and status mean nothing here.
   */
  async entitlement(ctx: ErpContext): Promise<Entitlement> {
    const row = await this.db.run(ctx, async (c) => (await c.query(`
      SELECT t.status, t.isolation_mode AS "isolationMode", s.pack_version_id AS "packVersion",
             ARRAY(SELECT f.code FROM platform.pack_feature pf JOIN platform.feature f ON f.id = pf.feature_id
                   WHERE pf.pack_version_id = s.pack_version_id ORDER BY f.code) AS features
      FROM platform.tenant t
      LEFT JOIN platform.subscription s ON s.tenant_id = t.id AND s.status <> 'canceled'`)).rows[0]);
    if (!row) throw apiError(404, 'NOT_FOUND', 'tenant not found');
    return row;
  }

  async subscribe(ctx: ErpContext, packVersionId: string): Promise<Subscription> {
    requirePlatformRole(ctx, ['super-admin']);
    const out = await this.db.run(ctx, async (c) => {
      await requireActiveTenant(c);
      const v = await sellable(c, packVersionId);
      const ins = await c.query(
        `INSERT INTO platform.subscription (tenant_id, pack_version_id, current_period_start, current_period_end)
         VALUES (current_setting('app.tenant_id')::uuid, $1, now(), now() + $2::interval)
         ON CONFLICT (tenant_id) DO NOTHING RETURNING id`,
        [packVersionId, v.billing_cycle === 'yearly' ? '1 year' : '1 month'],
      );
      if (!ins.rowCount) throw apiError(409, 'CONFLICT', 'tenant already has a subscription; change it instead');
      await record(c, ctx, ins.rows[0].id, null, packVersionId, '0.00', v.currency);
      return (await c.query(SELECT)).rows[0];
    });
    await this.cache.bust(ctx);
    return out;
  }

  /** Upgrade or downgrade, at once, prorated for the rest of the current period. */
  async change(ctx: ErpContext, packVersionId: string): Promise<Subscription & { proration: string }> {
    requirePlatformRole(ctx, ['super-admin']);
    const out = await this.db.run(ctx, async (c) => {
      await requireActiveTenant(c);
      // FOR UPDATE: two concurrent changes must not both prorate from the same old version.
      const { rows: [s] } = await c.query(
        `SELECT s.id, s.pack_version_id, s.current_period_start, s.current_period_end,
                v.price::text AS price, v.currency, v.billing_cycle, now() AS now
         FROM platform.subscription s JOIN platform.pack_version v ON v.id = s.pack_version_id FOR UPDATE OF s`,
      );
      if (!s) throw apiError(404, 'NOT_FOUND', 'no subscription; subscribe first');
      if (s.pack_version_id === packVersionId) throw apiError(409, 'CONFLICT', 'already on this pack version');
      const v = await sellable(c, packVersionId);
      if (v.currency !== s.currency || v.billing_cycle !== s.billing_cycle) {
        // shortcut: no cross-currency or monthly↔yearly change yet; needs a period reset rule (Q13).
        throw apiError(409, 'CONFLICT', 'changing currency or billing cycle is not supported');
      }
      const proration = prorate(s.price, v.price, s.current_period_start, s.current_period_end, s.now);
      await c.query('UPDATE platform.subscription SET pack_version_id = $1 WHERE id = $2', [packVersionId, s.id]);
      await record(c, ctx, s.id, s.pack_version_id, packVersionId, proration, v.currency);
      return { ...(await c.query(SELECT)).rows[0], proration };
    });
    await this.cache.bust(ctx);
    return out;
  }
}

async function requireActiveTenant(c: PoolClient) {
  const { rows: [t] } = await c.query('SELECT status FROM platform.tenant');
  if (t?.status !== 'active') throw apiError(409, 'CONFLICT', `tenant is ${t?.status ?? 'unknown'}`);
}

/** Only the latest published version of a pack is sold; older ones stay with their subscribers. */
async function sellable(c: PoolClient, id: string) {
  const { rows: [v] } = await c.query(
    `SELECT v.price::text AS price, v.currency, v.billing_cycle FROM platform.pack_version v
     WHERE v.id = $1 AND v.published_at IS NOT NULL
       AND v.version = (SELECT max(version) FROM platform.pack_version WHERE pack_id = v.pack_id AND published_at IS NOT NULL)`,
    [id],
  );
  if (!v) throw apiError(409, 'CONFLICT', 'not the latest published version of its pack');
  return v;
}

function record(c: PoolClient, ctx: ErpContext, subscriptionId: string, from: string | null, to: string, proration: string, currency: string) {
  return c.query(
    `INSERT INTO platform.subscription_change
       (tenant_id, subscription_id, from_pack_version_id, to_pack_version_id, proration, currency, actor_id)
     VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6)`,
    [subscriptionId, from, to, proration, currency, ctx.subject.userId],
  );
}
