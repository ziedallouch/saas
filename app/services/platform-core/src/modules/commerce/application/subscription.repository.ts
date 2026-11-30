import type { TxHandle } from '@erp/contracts';
import type { Subscription } from '../domain/subscription';

type Terms = { price: string; currency: string; billingCycle: string };

/** Every call runs on the caller's tenant transaction (TenantTx): RLS decides which subscription exists. */
export interface SubscriptionRepository {
  current(tx: TxHandle): Promise<Subscription | undefined>;
  /** Locks the subscription row for this transaction, with its version's terms and the database clock. */
  lockCurrent(tx: TxHandle): Promise<(Terms & { id: string; packVersionId: string; currentPeriodStart: Date; currentPeriodEnd: Date; now: Date }) | undefined>;
  /** A pack version (global) with the latest published version number of its pack. */
  version(tx: TxHandle, id: string): Promise<(Terms & { version: number; publishedAt: string | null; latestPublished: number | null }) | undefined>;
  /** null when the tenant already has a subscription. `period` is a Postgres interval. */
  insert(tx: TxHandle, packVersionId: string, period: string): Promise<string | null>;
  setPackVersion(tx: TxHandle, id: string, packVersionId: string): Promise<void>;
  record(tx: TxHandle, c: { subscriptionId: string; from: string | null; to: string; proration: string; currency: string; actorId: string }): Promise<void>;
  /** The pack version of the tenant's non-canceled subscription and its feature ids. */
  entitled(tx: TxHandle): Promise<{ packVersion: string; featureIds: string[] } | undefined>;
}
export const SUBSCRIPTION_REPOSITORY = Symbol('SUBSCRIPTION_REPOSITORY');
