import type { CatalogApi, ErpContext } from '@erp/contracts';
import { apiError } from '../../../shared/errors';
import type { PackRepository } from './pack.repository';

export type UnassignedFeatures = (ctx: ErpContext) => Promise<{ code: string; name: string }[]>;
export const UNASSIGNED_FEATURES = Symbol('UNASSIGNED_FEATURES');

/** §7b: active features in no published pack version — shipped, but nobody can buy them. Ordered by code. */
export const unassignedFeatures = (repo: PackRepository, catalog: CatalogApi): UnassignedFeatures => async (ctx) => {
  if (!ctx.platform) throw apiError(403, 'PERMISSION_DENIED', 'platform users only');
  const [features, sold] = await Promise.all([catalog.features(), repo.publishedFeatureIds()]);
  const published = new Set(sold);
  return features.filter((f) => f.status === 'active' && !published.has(f.id)).map(({ code, name }) => ({ code, name }));
};
