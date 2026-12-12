import type { CatalogApi, Entitlement, ErpContext, TenancyApi } from '@erp/contracts';
import { apiError } from '../../../shared/errors';
import type { TenantTx } from '../../../shared/tenant-tx';
import { codesOf } from '../domain/pack';
import type { SubscriptionRepository } from './subscription.repository';

export type ResolveEntitlement = (ctx: ErpContext) => Promise<Entitlement>;
export const ENTITLEMENT = Symbol('ENTITLEMENT');

/**
 * What the gateway caches on a Redis miss. Read from the database only: the caller's envelope is
 * the gateway's bootstrap one, so its features and status mean nothing here.
 */
export const entitlement = (tenantTx: TenantTx, repo: SubscriptionRepository, tenancy: TenancyApi, catalog: CatalogApi): ResolveEntitlement =>
  async (ctx) => {
    const { tenant, sub } = await tenantTx.runCentral(ctx, async (tx) => ({ tenant: await tenancy.state(tx), sub: await repo.entitled(tx) }));
    if (!tenant) throw apiError(404, 'NOT_FOUND', 'tenant not found');
    // After the transaction: the catalog reads from the same pool (never two connections at once).
    const ids = sub?.featureIds ?? [];
    const features = ids.length ? codesOf(await catalog.features(), (f) => ids.includes(f.id)) : [];
    return { status: tenant.status, isolationMode: tenant.isolationMode, packVersion: sub?.packVersion ?? null, features };
  };
