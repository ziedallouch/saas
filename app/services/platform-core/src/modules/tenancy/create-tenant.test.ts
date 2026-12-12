import { randomUUID } from 'node:crypto';
import type { AccessApi, ErpContext } from '@erp/contracts';
import { dbNameFor, TenantConnectionProvider } from '@erp/nest-platform';
import { asTenant, connect, urls } from '@erp/testing';
import { type Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantTxAdapter } from '../../shared/infrastructure/tenant-tx.adapter';
import { createTenant } from './application/create-tenant';
import { tenants } from './application/tenants';
import { DrizzleTenantRepository } from './infrastructure/tenant.repository.drizzle';

// Spec §6: the tenant row and its default roles are one transaction. Real database, as erp_app.

const pool = new Pool({ connectionString: urls.app, max: 2 });
const tenantTx = new TenantTxAdapter(new TenantConnectionProvider(pool));
const repo = new DrizzleTenantRepository();
const noCache = { bust: async () => {}, bustPermissions: async () => {} };
const staff: ErpContext = {
  v: 1, requestId: randomUUID(), issuedAt: 0, expiresAt: 1, subject: { userId: 'u', username: 'u' }, platform: { roles: ['super-admin'] },
};

let migrator: Client;
const ids: string[] = [];
const createTenantWith = (access: AccessApi) => {
  const id = randomUUID();
  ids.push(id);
  return createTenant(tenantTx, repo, access, tenants(tenantTx, repo, noCache), dbNameFor, () => id)(staff, 'T');
};
/** RLS shows a tenant only to itself, so count the tenants this file tried to create, one by one. */
const countTenants = async () => {
  let n = 0;
  for (const id of ids) n += (await asTenant(migrator, id, () => migrator.query('SELECT 1 FROM platform.tenant'))).rowCount!;
  return n;
};

beforeAll(async () => { migrator = await connect(urls.migrator); });
afterAll(async () => {
  for (const id of ids) await asTenant(migrator, id, () => migrator.query('DELETE FROM platform.tenant WHERE id = $1', [id]));
  await migrator?.end();
  await pool.end();
});

describe('createTenant', () => {
  it('creates the tenant and seeds its roles on the same transaction', async () => {
    let seededFor: string | undefined;
    const t = await createTenantWith({ onTenantCreated: async (id) => { seededFor = id; }, assignments: async () => [], permissionHolders: async () => [], roles: async () => [], disabled: async () => [] });
    expect(t).toMatchObject({ name: 'T', status: 'active', isolationMode: 'shared' });
    expect(seededFor).toBe(t.id);
    expect(await countTenants()).toBe(1);
  });

  it('leaves no tenant when role seeding fails', async () => {
    const before = await countTenants();
    await expect(createTenantWith({ onTenantCreated: async () => { throw new Error('boom'); }, assignments: async () => [], permissionHolders: async () => [], roles: async () => [], disabled: async () => [] })).rejects.toThrow('boom');
    expect(await countTenants()).toBe(before);
  });
});
