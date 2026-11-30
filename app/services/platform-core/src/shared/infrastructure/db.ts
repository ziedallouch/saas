import type { TxHandle } from '@erp/contracts';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool, PoolClient } from 'pg';

export type Db = NodePgDatabase<Record<string, never>>;

/** Drizzle over the open tenant transaction: same connection, so RLS and SET LOCAL still apply. */
export const dbOf = (tx: TxHandle): Db => drizzle(tx as unknown as PoolClient);

/** Drizzle over the erp_app pool, for global tables only (catalog, packs). */
export const dbOfPool = (pool: Pool): Db => drizzle(pool);
