import type { ErpContext } from '@erp/contracts';

/** Busts the gateway's cached entitlement and permissions. Call after commit, never inside the transaction. */
export interface CacheBuster {
  bust(ctx: ErpContext): Promise<void>;
  bustPermissions(ctx: ErpContext, userIds: string[]): Promise<void>;
}
export const CACHE_BUSTER = Symbol('CACHE_BUSTER');
