import type { CatalogApi, ErpContext, FeatureRef, PlatformRole, TxHandle } from '@erp/contracts';
import { apiError } from '../../../shared/errors';
import { requirePlatformRole } from '../../../shared/platform-role';
import {
  assertDraft, assertNoDraft, assertPublishable, codesOf, type Pack, removalDenied, unknownOrDeprecated, unmetPrerequisites,
} from '../domain/pack';
import { asConflict } from './conflict';
import type { PackRepository, PackRow } from './pack.repository';

// Packs are global (migration platform/0003), read from the erp_app pool like the catalog.
//
// Documentation §11b: composition is a product decision, price a pricing decision.
// Assumed: publishing (making a version sellable) is a product decision.
const PRODUCT: PlatformRole[] = ['super-admin', 'product-admin'];
const PRICING: PlatformRole[] = ['super-admin', 'pricing-admin'];

export interface Packs {
  list(ctx: ErpContext): Promise<Pack[]>;
  /** A new pack starts as an unpriced, empty draft v1. */
  create(ctx: ErpContext, p: { code: string; name: string; billingCycle: string }): Promise<Pack>;
  /** Next version as a draft copied from the latest one. One draft per pack at a time. */
  newDraft(ctx: ErpContext, packId: string): Promise<Pack>;
  /** Replaces the draft's composition. Only active catalog features can be sold. */
  setFeatures(ctx: ErpContext, versionId: string, codes: string[]): Promise<Pack>;
  setPrice(ctx: ErpContext, versionId: string, price: string, currency: string): Promise<Pack>;
  publish(ctx: ErpContext, versionId: string): Promise<Pack>;
}
export const PACKS = Symbol('PACKS');

/** Feature ids named through the catalog: pack composition never joins platform.feature. */
const named = (row: PackRow, features: FeatureRef[]): Pack => ({
  id: row.id, code: row.code, name: row.name,
  versions: row.versions.map(({ featureIds, ...v }) => ({ ...v, features: codesOf(features, (f) => featureIds.includes(f.id)) })),
});

type Step = (tx: TxHandle, packId: string, before: PackRow | null, features: FeatureRef[]) => Promise<{ packId: string; versionId: string }>;

export function packs(repo: PackRepository, catalog: CatalogApi): Packs {
  /**
   * One transaction per change, with its PackChangeAudit row (who, what, before, after).
   * The target is locked first, so two concurrent changes cannot interleave: a draft
   * version row, or the pack row when adding a version to it.
   */
  async function change(ctx: ErpContext, action: string, target: { packId?: string; versionId?: string }, step: Step): Promise<Pack> {
    // Read before the write checks out its pool connection: the catalog reads from the same pool,
    // and waiting on a second connection while holding one deadlocks the pool under load.
    const features = await catalog.features();
    return repo.write(async (tx) => {
      let packId = target.packId ?? '';
      if (target.versionId) {
        const v = await repo.lockVersion(tx, target.versionId);
        if (!v) throw apiError(404, 'NOT_FOUND', 'pack version not found');
        asConflict(() => assertDraft(v));
        packId = v.packId;
      } else if (packId && !(await repo.lockPack(tx, packId))) {
        throw apiError(404, 'NOT_FOUND', 'pack not found');
      }
      const before = packId ? await repo.get(tx, packId) : null;
      const done = await step(tx, packId, before, features);
      const after = named(await repo.get(tx, done.packId), features);
      // tenants_affected is 0 by construction: drafts have no subscribers, and a subscription
      // keeps the version it bought. Revisit if Q1 is answered "changes reach existing tenants".
      await repo.audit(tx, {
        actorId: ctx.subject.userId, packId: done.packId, versionId: done.versionId, action,
        before: before && named(before, features), after,
      });
      return after;
    });
  }

  const version = (pack: PackRow | null, id: string) => pack!.versions.find((v) => v.id === id)!;

  return {
    async list(ctx) {
      requirePlatformRole(ctx, ['super-admin', 'product-admin', 'pricing-admin', 'support', 'support-write']);
      const [rows, features] = await Promise.all([repo.list(), catalog.features()]);
      return rows.map((r) => named(r, features));
    },

    create(ctx, p) {
      requirePlatformRole(ctx, PRODUCT);
      return change(ctx, 'create', {}, async (tx) => {
        const packId = await repo.insertPack(tx, p.code, p.name);
        if (!packId) throw apiError(409, 'CONFLICT', `pack ${p.code} already exists`);
        const versionId = await repo.insertVersion(tx, { packId, version: 1, price: null, currency: null, billingCycle: p.billingCycle });
        return { packId, versionId };
      });
    },

    newDraft(ctx, packId) {
      requirePlatformRole(ctx, PRODUCT);
      return change(ctx, 'new_draft', { packId }, async (tx, _, before) => {
        const latest = before!.versions.at(-1)!;
        asConflict(() => assertNoDraft(latest));
        const versionId = await repo.insertVersion(tx, { ...latest, packId, version: latest.version + 1 });
        await repo.setFeatures(tx, versionId, latest.featureIds);
        return { packId, versionId };
      });
    },

    setFeatures(ctx, versionId, codes) {
      requirePlatformRole(ctx, PRODUCT);
      return change(ctx, 'set_features', { versionId }, async (tx, packId, before, features) => {
        const missing = unknownOrDeprecated(codes, features);
        if (missing.length) throw apiError(400, 'INVALID_REQUEST', `unknown or deprecated features: ${missing.join(', ')}`);
        await repo.setFeatures(tx, versionId, features.filter((f) => codes.includes(f.code)).map((f) => f.id));
        const broken = unmetPrerequisites(codes, features);
        if (broken.length) throw apiError(400, 'INVALID_REQUEST', `missing prerequisites: ${broken.join(', ')}`);
        const sold = before!.versions.filter((v) => v.publishedAt).at(-1)?.featureIds ?? [];
        const removed = removalDenied(codesOf(features, (f) => sold.includes(f.id)), codes, features, !!ctx.platform?.roles.includes('super-admin'));
        if (removed.length) throw apiError(403, 'PERMISSION_DENIED', `removing ${removed.join(', ')} from the pack requires super-admin`);
        return { packId, versionId };
      });
    },

    setPrice(ctx, versionId, price, currency) {
      requirePlatformRole(ctx, PRICING);
      return change(ctx, 'set_price', { versionId }, async (tx, packId) => {
        await repo.setPrice(tx, versionId, price, currency);
        return { packId, versionId };
      });
    },

    publish(ctx, versionId) {
      requirePlatformRole(ctx, PRODUCT);
      return change(ctx, 'publish', { versionId }, async (tx, packId, before, features) => {
        const v = version(before, versionId);
        asConflict(() => assertPublishable({ price: v.price, features: codesOf(features, (f) => v.featureIds.includes(f.id)) }, features));
        await repo.publish(tx, versionId);
        return { packId, versionId };
      });
    },
  };
}
