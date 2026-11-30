import { randomUUID } from 'node:crypto';
import type { ErpContext } from '@erp/contracts';
import { TenantConnectionProvider, TenantContextError } from '@erp/nest-platform';
import { asTenant, connect, urls } from '@erp/testing';
import { pgSchema, uuid } from 'drizzle-orm/pg-core';
import { Pool, type Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbOf } from './db';
import { TenantTxAdapter } from './tenant-tx.adapter';

// Local table: the test must not depend on tenancy's schema.ts, which lands later.
const tenant = pgSchema('platform').table('tenant', { id: uuid('id').primaryKey() });

const pool = new Pool({ connectionString: urls.app, max: 1 });
const adapter = new TenantTxAdapter(new TenantConnectionProvider(pool));
let migrator: Client;
const a = randomUUID();
const b = randomUUID();

const envelope = (over: Partial<ErpContext>): ErpContext => ({
  v: 1, requestId: randomUUID(), issuedAt: 0, expiresAt: 1, subject: { userId: 'u', username: 'u' }, ...over,
});
const tenantCtx = (tenantId: string) =>
  envelope({ tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {} } });

beforeAll(async () => {
  migrator = await connect(urls.migrator);
  for (const t of [a, b]) {
    await asTenant(migrator, t, () => migrator.query('INSERT INTO platform.tenant (id, name) VALUES ($1, $2)', [t, t]));
  }
});

afterAll(async () => {
  for (const t of [a, b]) {
    await asTenant(migrator, t, () => migrator.query('DELETE FROM platform.tenant WHERE id = $1', [t]));
  }
  await migrator?.end();
  await pool.end();
});

describe('TenantTxAdapter', () => {
  it('fails closed with no tenant and no acting-on target', async () => {
    await expect(adapter.run(envelope({ platform: { roles: ['support'] } }), async () => 1))
      .rejects.toBeInstanceOf(TenantContextError);
  });

  it('hands fn a tx whose queries see only the context tenant', async () => {
    const ids = await adapter.run(tenantCtx(a), async (tx) => (await dbOf(tx).select({ id: tenant.id }).from(tenant)).map((r) => r.id));
    expect(ids).toEqual([a]);
  });
});
