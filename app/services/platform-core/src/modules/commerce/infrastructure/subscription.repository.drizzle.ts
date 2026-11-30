import type { TxHandle } from '@erp/contracts';
import { and, eq, isNotNull, max, ne, sql } from 'drizzle-orm';
import { dbOf } from '../../../shared/infrastructure/db';
import type { SubscriptionRepository } from '../application/subscription.repository';
import type { Subscription } from '../domain/subscription';
import { pack, packFeature, packVersion, subscription, subscriptionChange } from './schema';

// Every call runs on the caller's tenant transaction (TenantTx), so RLS decides which subscription
// exists. New rows take tenant_id from the SET LOCAL. Pack versions are global and read on the same
// connection, so no second pool connection is ever checked out here.

const currentTenant = sql`current_setting('app.tenant_id')::uuid`;
/** Decimal string, exactly as Postgres prints numeric(12,2): money never goes through a float. */
const price = sql<string>`${packVersion.price}::text`;

export class DrizzleSubscriptionRepository implements SubscriptionRepository {
  async current(tx: TxHandle): Promise<Subscription | undefined> {
    const [s] = await dbOf(tx).select({
      id: subscription.id, status: subscription.status,
      currentPeriodStart: subscription.currentPeriodStart, currentPeriodEnd: subscription.currentPeriodEnd,
      pack: {
        code: pack.code, version: packVersion.version, versionId: packVersion.id, price,
        currency: packVersion.currency, billingCycle: packVersion.billingCycle,
      },
    }).from(subscription)
      .innerJoin(packVersion, eq(packVersion.id, subscription.packVersionId))
      .innerJoin(pack, eq(pack.id, packVersion.packId));
    return s as Subscription | undefined; // a subscribed version is published, so it has a currency
  }

  async lockCurrent(tx: TxHandle) {
    const db = dbOf(tx);
    // Lock first, alone: Drizzle renders FOR UPDATE OF schema-qualified, which Postgres refuses,
    // and a plain FOR UPDATE on the join would lock the (global) pack version too.
    const [s] = await db.select({
      id: subscription.id, packVersionId: subscription.packVersionId,
      currentPeriodStart: subscription.currentPeriodStart, currentPeriodEnd: subscription.currentPeriodEnd,
      now: sql`now()`.mapWith(subscription.currentPeriodStart),
    }).from(subscription).for('update');
    if (!s) return undefined;
    const [v] = await db.select({ price, currency: packVersion.currency, billingCycle: packVersion.billingCycle })
      .from(packVersion).where(eq(packVersion.id, s.packVersionId));
    return { ...s, ...v, currency: v.currency! };
  }

  async version(tx: TxHandle, id: string) {
    const db = dbOf(tx);
    const [v] = await db.select({
      packId: packVersion.packId, version: packVersion.version, publishedAt: sql<string | null>`${packVersion.publishedAt}::text`,
      price, currency: packVersion.currency, billingCycle: packVersion.billingCycle,
    }).from(packVersion).where(eq(packVersion.id, id));
    if (!v) return undefined;
    const [{ latest }] = await db.select({ latest: max(packVersion.version) }).from(packVersion)
      .where(and(eq(packVersion.packId, v.packId), isNotNull(packVersion.publishedAt)));
    return { ...v, currency: v.currency!, latestPublished: latest };
  }

  async insert(tx: TxHandle, packVersionId: string, period: string): Promise<string | null> {
    const [s] = await dbOf(tx).insert(subscription).values({
      tenantId: currentTenant, packVersionId,
      // Interval arithmetic stays in SQL, on the database clock.
      currentPeriodStart: sql`now()`, currentPeriodEnd: sql`now() + ${period}::interval`,
    }).onConflictDoNothing({ target: subscription.tenantId }).returning({ id: subscription.id });
    return s?.id ?? null;
  }

  async setPackVersion(tx: TxHandle, id: string, packVersionId: string): Promise<void> {
    await dbOf(tx).update(subscription).set({ packVersionId }).where(eq(subscription.id, id));
  }

  async record(tx: TxHandle, c: { subscriptionId: string; from: string | null; to: string; proration: string; currency: string; actorId: string }) {
    // No RETURNING: erp_app may only append here.
    await dbOf(tx).insert(subscriptionChange).values({
      tenantId: currentTenant, subscriptionId: c.subscriptionId, fromPackVersionId: c.from, toPackVersionId: c.to,
      proration: c.proration, currency: c.currency, actorId: c.actorId,
    });
  }

  async entitled(tx: TxHandle) {
    const db = dbOf(tx);
    const [s] = await db.select({ packVersion: subscription.packVersionId }).from(subscription).where(ne(subscription.status, 'canceled'));
    if (!s) return undefined;
    const links = await db.select({ id: packFeature.featureId }).from(packFeature).where(eq(packFeature.packVersionId, s.packVersion));
    return { packVersion: s.packVersion, featureIds: links.map((l) => l.id) };
  }
}
