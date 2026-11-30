import type { TxHandle } from '@erp/contracts';
import { asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Provider } from '@nestjs/common';
import { Pool } from 'pg';
import { type Db, dbOfPool } from '../../../shared/infrastructure/db';
import { PACK_REPOSITORY, type PackRepository, type PackRow } from '../application/pack.repository';
import { pack, packChangeAudit, packFeature, packVersion } from './schema';

// Packs are global (migration platform/0003): no tenant_id, no RLS, so they are read from the
// erp_app pool, not through TenantConnectionProvider. A write's TxHandle is the Drizzle
// transaction that `write` opened on one pool connection; only this file turns it back.

const on = (tx: TxHandle) => tx as unknown as Db;

/** Decimal string, exactly as Postgres prints numeric(12,2): money never goes through a float. */
const price = sql<string | null>`${packVersion.price}::text`;
/** The same ISO text json_build_object produced before, microseconds and offset included. */
const publishedAt = sql<string | null>`to_json(${packVersion.publishedAt}) #>> '{}'`;

export class DrizzlePackRepository implements PackRepository {
  constructor(private readonly db: Db) {}

  /** One snapshot for the three reads, as the single statement it replaces had. */
  list(): Promise<PackRow[]> {
    return this.db.transaction((t) => rows(t as unknown as Db), { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  write<T>(fn: (tx: TxHandle) => Promise<T>): Promise<T> {
    return this.db.transaction((t) => fn(t as unknown as TxHandle));
  }

  async get(tx: TxHandle, packId: string): Promise<PackRow> {
    return (await rows(on(tx), packId))[0];
  }

  async lockVersion(tx: TxHandle, id: string) {
    const [v] = await on(tx).select({ packId: packVersion.packId, version: packVersion.version, publishedAt })
      .from(packVersion).where(eq(packVersion.id, id)).for('update');
    return v;
  }

  async lockPack(tx: TxHandle, id: string): Promise<boolean> {
    return (await on(tx).select({ id: pack.id }).from(pack).where(eq(pack.id, id)).for('update')).length > 0;
  }

  async insertPack(tx: TxHandle, code: string, name: string): Promise<string | null> {
    try {
      const [p] = await on(tx).insert(pack).values({ code, name }).returning({ id: pack.id });
      return p.id;
    } catch (e) {
      if ((e as { code?: string }).code === '23505') return null;
      throw e;
    }
  }

  async insertVersion(tx: TxHandle, v: { packId: string; version: number; price: string | null; currency: string | null; billingCycle: string }) {
    const [row] = await on(tx).insert(packVersion).values({
      packId: v.packId, version: v.version, price: v.price, currency: v.currency, billingCycle: v.billingCycle as 'monthly' | 'yearly',
    }).returning({ id: packVersion.id });
    return row.id;
  }

  async setFeatures(tx: TxHandle, versionId: string, featureIds: string[]): Promise<void> {
    const db = on(tx);
    await db.delete(packFeature).where(eq(packFeature.packVersionId, versionId));
    if (featureIds.length) await db.insert(packFeature).values(featureIds.map((featureId) => ({ packVersionId: versionId, featureId })));
  }

  async setPrice(tx: TxHandle, versionId: string, p: string, currency: string): Promise<void> {
    await on(tx).update(packVersion).set({ price: p, currency }).where(eq(packVersion.id, versionId));
  }

  async publish(tx: TxHandle, versionId: string): Promise<void> {
    await on(tx).update(packVersion).set({ publishedAt: sql`now()` }).where(eq(packVersion.id, versionId));
  }

  async audit(tx: TxHandle, e: { actorId: string; packId: string; versionId: string; action: string; before: unknown; after: unknown }) {
    // No RETURNING: erp_app may only append here.
    await on(tx).insert(packChangeAudit).values({
      actorId: e.actorId, packId: e.packId, packVersionId: e.versionId, action: e.action, before: e.before, after: e.after, tenantsAffected: 0,
    });
  }

  async publishedFeatureIds(): Promise<string[]> {
    const r = await this.db.selectDistinct({ id: packFeature.featureId }).from(packFeature)
      .innerJoin(packVersion, eq(packVersion.id, packFeature.packVersionId)).where(isNotNull(packVersion.publishedAt));
    return r.map((x) => x.id);
  }
}

/** Packs ordered by code (or the one asked for), each with its versions ordered by version. */
async function rows(db: Db, packId?: string): Promise<PackRow[]> {
  const packs = await db.select({ id: pack.id, code: pack.code, name: pack.name }).from(pack)
    .where(packId ? eq(pack.id, packId) : undefined).orderBy(asc(pack.code));
  if (!packs.length) return [];
  const versions = await db.select({
    id: packVersion.id, packId: packVersion.packId, version: packVersion.version, price, currency: packVersion.currency,
    billingCycle: packVersion.billingCycle, publishedAt,
  }).from(packVersion).where(packId ? eq(packVersion.packId, packId) : undefined).orderBy(asc(packVersion.version));
  const links = !versions.length ? [] : await db.select().from(packFeature)
    .where(packId ? inArray(packFeature.packVersionId, versions.map((v) => v.id)) : undefined);
  return packs.map((p) => ({
    ...p,
    versions: versions.filter((v) => v.packId === p.id).map(({ packId: _, ...v }) => ({
      ...v, featureIds: links.filter((l) => l.packVersionId === v.id).map((l) => l.featureId),
    })),
  }));
}

export const packRepositoryProvider: Provider = {
  provide: PACK_REPOSITORY, useFactory: (pool: Pool) => new DrizzlePackRepository(dbOfPool(pool)), inject: [Pool],
};
