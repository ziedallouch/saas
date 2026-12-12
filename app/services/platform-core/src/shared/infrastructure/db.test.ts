import { randomUUID } from 'node:crypto';
import { TenantConnectionProvider } from '@erp/nest-platform';
import { asTenant, connect, urls } from '@erp/testing';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbOf, dbOfPool } from './db';

// max: 2, so a nested checkout would succeed here: only the guard can make it fail.
const pool = new Pool({ connectionString: urls.app, max: 2 });
const provider = new TenantConnectionProvider(pool);
const db = dbOfPool(pool);
const ctx = {
  v: 1 as const, requestId: randomUUID(), issuedAt: 0, expiresAt: 1, subject: { userId: 'u', username: 'u' },
  tenant: { tenantId: randomUUID(), isolationMode: 'shared' as const, status: 'active' as const, features: [], permissions: [], scopes: {} },
};
const one = sql`select 1 as one`;
const nested = 'nested database checkout while a tenant transaction is open';

// run() refuses a tenant without a row.
const tenantRow = async (sqlText: string) => {
  const m = await connect(urls.migrator);
  try { await asTenant(m, ctx.tenant.tenantId, () => m.query(sqlText, [ctx.tenant.tenantId])); } finally { await m.end(); }
};
beforeAll(() => tenantRow("INSERT INTO platform.tenant (id, name) VALUES ($1, 'db-test')"));
afterAll(async () => {
  await tenantRow('DELETE FROM platform.tenant WHERE id = $1');
  await pool.end();
});

describe('dbOfPool', () => {
  it('reads and opens transactions outside a tenant transaction', async () => {
    expect((await db.execute(one)).rows).toEqual([{ one: 1 }]);
    expect(await db.transaction(async (t) => (await t.execute(one)).rows)).toEqual([{ one: 1 }]);
  });

  it('refuses a pool read or a pool transaction inside a tenant transaction', async () => {
    await expect(provider.run(ctx, () => db.execute(one))).rejects.toThrow(nested);
    await expect(provider.run(ctx, () => db.transaction(async () => undefined))).rejects.toThrow(nested);
  });

  it('still reads on the tenant transaction itself', async () => {
    const rows = await provider.run(ctx, async (c) => (await dbOf(c as never).execute(one)).rows);
    expect(rows).toEqual([{ one: 1 }]);
  });
});
