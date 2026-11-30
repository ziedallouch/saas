import { Inject, Injectable } from '@nestjs/common';
import type { ErpContext, PlatformRole } from '@erp/contracts';
import { Pool, type PoolClient } from 'pg';
import { apiError } from '../shared/errors';
import { requirePlatformRole } from '../shared/platform-role';

// Packs are global (migration platform/0003), read from the erp_app pool like the catalog.
// Versioned per the Q1 assumption: edits happen on a draft, publishing freezes it, and a
// subscription pins the version it bought — so no write here reaches an existing tenant.
//
// Documentation §11b: composition is a product decision, price a pricing decision.
// Assumed: publishing (making a version sellable) is a product decision.
const PRODUCT: PlatformRole[] = ['super-admin', 'product-admin'];
const PRICING: PlatformRole[] = ['super-admin', 'pricing-admin'];

export interface PackVersion {
  id: string;
  version: number;
  price: string | null; // decimal string: money never goes through a float
  currency: string | null;
  billingCycle: 'monthly' | 'yearly';
  publishedAt: string | null;
  features: string[];
}
export interface Pack { id: string; code: string; name: string; versions: PackVersion[] }

const PACKS = `
  SELECT p.id, p.code, p.name, COALESCE((
    SELECT json_agg(json_build_object(
      'id', v.id, 'version', v.version, 'price', v.price::text, 'currency', v.currency,
      'billingCycle', v.billing_cycle, 'publishedAt', v.published_at,
      'features', ARRAY(SELECT f.code FROM platform.pack_feature pf JOIN platform.feature f ON f.id = pf.feature_id
                        WHERE pf.pack_version_id = v.id ORDER BY f.code)) ORDER BY v.version)
    FROM platform.pack_version v WHERE v.pack_id = p.id), '[]') AS versions
  FROM platform.pack p`;

@Injectable()
export class PackService {
  constructor(@Inject(Pool) private readonly pool: Pool) {}

  async list(ctx: ErpContext): Promise<Pack[]> {
    requirePlatformRole(ctx, ['super-admin', 'product-admin', 'pricing-admin', 'support', 'support-write']);
    return (await this.pool.query(`${PACKS} ORDER BY p.code`)).rows;
  }

  /** A new pack starts as an unpriced, empty draft v1. */
  create(ctx: ErpContext, p: { code: string; name: string; billingCycle: string }): Promise<Pack> {
    requirePlatformRole(ctx, PRODUCT);
    return this.change(ctx, 'create', {}, async (db) => {
      const packId = await db.query('INSERT INTO platform.pack (code, name) VALUES ($1, $2) RETURNING id', [p.code, p.name]).then(
        (r) => r.rows[0].id as string,
        (e) => { throw e.code === '23505' ? apiError(409, 'CONFLICT', `pack ${p.code} already exists`) : e; },
      );
      const v = await db.query(
        'INSERT INTO platform.pack_version (pack_id, version, billing_cycle) VALUES ($1, 1, $2) RETURNING id', [packId, p.billingCycle],
      );
      return { packId, versionId: v.rows[0].id };
    });
  }

  /** Next version as a draft copied from the latest one. One draft per pack at a time. */
  newDraft(ctx: ErpContext, packId: string): Promise<Pack> {
    requirePlatformRole(ctx, PRODUCT);
    return this.change(ctx, 'new_draft', { packId }, async (db) => {
      const { rows: [latest] } = await db.query(
        'SELECT id, version, published_at FROM platform.pack_version WHERE pack_id = $1 ORDER BY version DESC LIMIT 1', [packId],
      );
      if (!latest.published_at) throw apiError(409, 'CONFLICT', `version ${latest.version} is still a draft`);
      const { rows: [v] } = await db.query(
        `INSERT INTO platform.pack_version (pack_id, version, price, currency, billing_cycle)
         SELECT pack_id, version + 1, price, currency, billing_cycle FROM platform.pack_version WHERE id = $1 RETURNING id`,
        [latest.id],
      );
      await db.query(
        'INSERT INTO platform.pack_feature SELECT $1, feature_id FROM platform.pack_feature WHERE pack_version_id = $2', [v.id, latest.id],
      );
      return { packId, versionId: v.id };
    });
  }

  /** Replaces the draft's composition. Only active catalog features can be sold. */
  setFeatures(ctx: ErpContext, versionId: string, codes: string[]): Promise<Pack> {
    requirePlatformRole(ctx, PRODUCT);
    return this.change(ctx, 'set_features', { versionId }, async (db, packId) => {
      const { rows } = await db.query("SELECT id, code FROM platform.feature WHERE code = ANY($1) AND status = 'active'", [codes]);
      const missing = [...new Set(codes)].filter((c) => !rows.some((r) => r.code === c));
      if (missing.length) throw apiError(400, 'INVALID_REQUEST', `unknown or deprecated features: ${missing.join(', ')}`);
      await db.query('DELETE FROM platform.pack_feature WHERE pack_version_id = $1', [versionId]);
      await db.query('INSERT INTO platform.pack_feature SELECT $1, unnest($2::uuid[])', [versionId, rows.map((r) => r.id)]);
      const broken = await unmetPrerequisites(db, versionId);
      if (broken.length) throw apiError(400, 'INVALID_REQUEST', `missing prerequisites: ${broken.join(', ')}`);
      // §11b: removal is a higher privilege than addition. Versions keep existing subscribers
      // whole, but dropping a feature the pack sells today changes what new clients get.
      // Dropping a deprecated one is housekeeping — publishing requires it.
      const { rows: removed } = await db.query(
        `SELECT f.code FROM platform.pack_feature pf JOIN platform.feature f ON f.id = pf.feature_id
         WHERE pf.pack_version_id = (SELECT id FROM platform.pack_version WHERE pack_id = $1 AND published_at IS NOT NULL
                                     ORDER BY version DESC LIMIT 1)
           AND f.status = 'active' AND NOT (f.code = ANY($2)) ORDER BY f.code`,
        [packId, codes],
      );
      if (removed.length && !ctx.platform?.roles.includes('super-admin')) {
        throw apiError(403, 'PERMISSION_DENIED', `removing ${removed.map((r) => r.code).join(', ')} from the pack requires super-admin`);
      }
      return { packId, versionId };
    });
  }

  setPrice(ctx: ErpContext, versionId: string, price: string, currency: string): Promise<Pack> {
    requirePlatformRole(ctx, PRICING);
    return this.change(ctx, 'set_price', { versionId }, async (db, packId) => {
      await db.query('UPDATE platform.pack_version SET price = $2, currency = $3 WHERE id = $1', [versionId, price, currency]);
      return { packId, versionId };
    });
  }

  publish(ctx: ErpContext, versionId: string): Promise<Pack> {
    requirePlatformRole(ctx, PRODUCT);
    return this.change(ctx, 'publish', { versionId }, async (db, packId) => {
      const { rows: [v] } = await db.query(
        `SELECT price, EXISTS (SELECT 1 FROM platform.pack_feature WHERE pack_version_id = $1) AS composed
         FROM platform.pack_version WHERE id = $1`, [versionId],
      );
      if (v.price === null) throw apiError(409, 'CONFLICT', 'a version needs a price before it is published');
      if (!v.composed) throw apiError(409, 'CONFLICT', 'a version needs at least one feature before it is published');
      // Checked again here: the draft may be a copy of an older version, or a manifest may
      // have changed prerequisites or deprecated a feature since it was composed.
      const { rows: stale } = await db.query(
        `SELECT f.code FROM platform.pack_feature pf JOIN platform.feature f ON f.id = pf.feature_id
         WHERE pf.pack_version_id = $1 AND f.status = 'deprecated' ORDER BY f.code`, [versionId],
      );
      if (stale.length) throw apiError(409, 'CONFLICT', `deprecated features cannot be sold: ${stale.map((r) => r.code).join(', ')}`);
      const broken = await unmetPrerequisites(db, versionId);
      if (broken.length) throw apiError(409, 'CONFLICT', `missing prerequisites: ${broken.join(', ')}`);
      await db.query('UPDATE platform.pack_version SET published_at = now() WHERE id = $1', [versionId]);
      return { packId, versionId };
    });
  }

  /**
   * One transaction per change, with its PackChangeAudit row (who, what, before, after).
   * The target is locked first, so two concurrent changes cannot interleave: a draft
   * version row, or the pack row when adding a version to it.
   */
  private async change(
    ctx: ErpContext, action: string, target: { packId?: string; versionId?: string },
    fn: (db: PoolClient, packId: string) => Promise<{ packId: string; versionId: string }>,
  ): Promise<Pack> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const read = async (id: string): Promise<Pack> => (await db.query(`${PACKS} WHERE p.id = $1`, [id])).rows[0];
      let packId = target.packId ?? '';
      if (target.versionId) {
        const { rows: [v] } = await db.query(
          'SELECT pack_id, version, published_at FROM platform.pack_version WHERE id = $1 FOR UPDATE', [target.versionId],
        );
        if (!v) throw apiError(404, 'NOT_FOUND', 'pack version not found');
        // The DB triggers refuse it too; this gives the caller a 409 instead of a 500.
        if (v.published_at) throw apiError(409, 'CONFLICT', `version ${v.version} is published and frozen; create a new draft`);
        packId = v.pack_id;
      } else if (packId && !(await db.query('SELECT 1 FROM platform.pack WHERE id = $1 FOR UPDATE', [packId])).rowCount) {
        throw apiError(404, 'NOT_FOUND', 'pack not found');
      }
      const before = packId ? await read(packId) : null;
      const done = await fn(db, packId);
      const after = await read(done.packId);
      // tenants_affected is 0 by construction: drafts have no subscribers, and a subscription
      // keeps the version it bought. Revisit if Q1 is answered "changes reach existing tenants".
      await db.query(
        `INSERT INTO platform.pack_change_audit (actor_id, pack_id, pack_version_id, action, before, after, tenants_affected)
         VALUES ($1, $2, $3, $4, $5, $6, 0)`,
        [ctx.subject.userId, done.packId, done.versionId, action, before && JSON.stringify(before), JSON.stringify(after)],
      );
      await db.query('COMMIT');
      db.release();
      return after;
    } catch (e) {
      await db.query('ROLLBACK').then(() => db.release(), (err) => db.release(err));
      throw e;
    }
  }
}

/**
 * Documentation §7: pack composition is validated against feature prerequisites at
 * configuration time, so an invalid pack is rejected when built, not found when a client
 * subscribes. Direct prerequisites suffice: if every included feature's direct ones are
 * included, the whole chain is.
 */
async function unmetPrerequisites(db: PoolClient, versionId: string): Promise<string[]> {
  const { rows } = await db.query(
    `SELECT f.code, r.code AS requires
     FROM platform.pack_feature pf
     JOIN platform.feature_prerequisite fp ON fp.feature_id = pf.feature_id
     JOIN platform.feature f ON f.id = fp.feature_id
     JOIN platform.feature r ON r.id = fp.requires_feature_id
     WHERE pf.pack_version_id = $1
       AND NOT EXISTS (SELECT 1 FROM platform.pack_feature x WHERE x.pack_version_id = $1 AND x.feature_id = fp.requires_feature_id)
     ORDER BY f.code, r.code`,
    [versionId],
  );
  return rows.map((r) => `${r.code} requires ${r.requires}`);
}
