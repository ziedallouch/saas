import type { Provider } from '@nestjs/common';
import { and, asc, count, eq, isNotNull, max, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import { type Db, dbOfPool } from '../../../shared/infrastructure/db';
import { PACK_SUBSCRIBER_REPOSITORY, type PackSubscriberRepository } from '../application/pack-subscribers';
import { packSubscriber, packVersion, tenantDirectory } from './schema';

/** Global tables, no RLS: read on the shared erp_app pool, outside a tenant transaction. */
export class DrizzlePackSubscribers implements PackSubscriberRepository {
  constructor(private readonly db: Db) {}

  counts(packId: string) {
    return this.db.select({ versionId: packVersion.id, version: packVersion.version, tenants: count() })
      .from(packSubscriber)
      .innerJoin(packVersion, eq(packVersion.id, packSubscriber.packVersionId))
      .where(eq(packVersion.packId, packId))
      .groupBy(packVersion.id, packVersion.version)
      .orderBy(asc(packVersion.version));
  }

  async version(id: string) {
    const [v] = await this.db.select({ packId: packVersion.packId, version: packVersion.version, publishedAt: packVersion.publishedAt })
      .from(packVersion).where(eq(packVersion.id, id));
    if (!v) return undefined;
    const [{ latest }] = await this.db.select({ latest: max(packVersion.version) }).from(packVersion)
      .where(and(eq(packVersion.packId, v.packId), isNotNull(packVersion.publishedAt)));
    return { version: v.version, publishedAt: v.publishedAt?.toISOString() ?? null, latestPublished: latest };
  }

  behind(versionId: string) {
    const target = alias(packVersion, 'target');
    return this.db.select({ tenantId: packSubscriber.tenantId, name: tenantDirectory.name, status: tenantDirectory.status })
      .from(packSubscriber)
      .innerJoin(packVersion, eq(packVersion.id, packSubscriber.packVersionId))
      .innerJoin(target, and(eq(target.packId, packVersion.packId), eq(target.id, versionId), ne(packVersion.id, target.id)))
      .innerJoin(tenantDirectory, eq(tenantDirectory.id, packSubscriber.tenantId))
      .orderBy(asc(tenantDirectory.name));
  }
}

export const packSubscriberRepositoryProvider: Provider = {
  provide: PACK_SUBSCRIBER_REPOSITORY, useFactory: (pool: Pool) => new DrizzlePackSubscribers(dbOfPool(pool)), inject: [Pool],
};
