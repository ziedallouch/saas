import type { TxHandle } from '@erp/contracts';
import { assertNoOpenTenantTx } from '@erp/nest-platform';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool, PoolClient } from 'pg';

export type Db = NodePgDatabase<Record<string, never>>;

/** Drizzle over the open tenant transaction: same connection, so RLS and SET LOCAL still apply. */
export const dbOf = (tx: TxHandle): Db => drizzle(tx as unknown as PoolClient);

/**
 * Drizzle over the erp_app pool, for global tables only (catalog, packs). Every checkout (a read,
 * or a transaction's connect) throws inside an open tenant transaction instead of risking a deadlock.
 */
export const dbOfPool = (pool: Pool): Db => drizzle(new Proxy(pool, {
  get(target, prop) {
    const value = Reflect.get(target, prop);
    if (prop !== 'connect' && prop !== 'query') return value;
    return (...args: unknown[]) => {
      assertNoOpenTenantTx();
      return value.apply(target, args);
    };
  },
}));
