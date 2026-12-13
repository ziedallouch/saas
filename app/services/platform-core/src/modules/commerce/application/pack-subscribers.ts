import type { ErpContext, TenantStatus } from '@erp/contracts';
import { apiError, AppError } from '../../../shared/errors';
import { requirePlatformRole } from '../../../shared/platform-role';
import { isSellable } from '../domain/pack';
import type { Subscriptions } from './subscriptions';

export interface PackSubscriberRepository {
  /** Tenants per version of a pack, versions without subscribers left out. */
  counts(packId: string): Promise<{ versionId: string; version: number; tenants: number }[]>;
  /** A version with the latest published version number of its pack; undefined when it does not exist. */
  version(id: string): Promise<{ version: number; publishedAt: string | null; latestPublished: number | null } | undefined>;
  /** Tenants on another version of the given version's pack. */
  behind(versionId: string): Promise<{ tenantId: string; name: string; status: TenantStatus }[]>;
}
export const PACK_SUBSCRIBER_REPOSITORY = Symbol('PACK_SUBSCRIBER_REPOSITORY');

export interface MoveResult { moved: number; skipped: { name: string; status: TenantStatus }[]; failed: { name: string; message: string }[] }

export interface PackSubscribers {
  counts(ctx: ErpContext, packId: string): Promise<{ versionId: string; version: number; tenants: number }[]>;
  /** Moves every active tenant on an older (or other) version of the pack to this one. */
  moveAll(ctx: ErpContext, versionId: string): Promise<MoveResult>;
}
export const PACK_SUBSCRIBERS = Symbol('PACK_SUBSCRIBERS');

export function packSubscribers(repo: PackSubscriberRepository, subs: Subscriptions): PackSubscribers {
  return {
    async counts(ctx, packId) {
      requirePlatformRole(ctx, ['super-admin', 'product-admin', 'pricing-admin', 'support', 'support-write']);
      return repo.counts(packId);
    },

    async moveAll(ctx, versionId) {
      requirePlatformRole(ctx, ['super-admin']);
      // Checked once here so a wrong target is one 409, not one refusal per tenant.
      const v = await repo.version(versionId);
      if (!v) throw apiError(404, 'NOT_FOUND', 'pack version not found');
      if (!isSellable(v, v.latestPublished)) throw apiError(409, 'CONFLICT', 'not the latest published version of its pack');
      const tenants = await repo.behind(versionId);
      const out: MoveResult = { moved: 0, skipped: [], failed: [] };
      // Each tenant goes through the same change as the per-tenant route: its own transaction, proration,
      // subscription_change row, admin_access_log entry and cache bust. A refusal stops that tenant only.
      // shortcut: one request does them all in turn; move it to a background job once that takes minutes.
      for (const t of tenants) {
        if (t.status !== 'active') { out.skipped.push({ name: t.name, status: t.status }); continue; }
        try {
          await subs.change({ ...ctx, platform: { ...ctx.platform!, actingOnTenantId: t.tenantId } }, versionId);
          out.moved++;
        } catch (e) {
          if (!(e instanceof AppError)) throw e; // not a refusal: stop, and say so
          out.failed.push({ name: t.name, message: e.message });
        }
      }
      return out;
    },
  };
}
