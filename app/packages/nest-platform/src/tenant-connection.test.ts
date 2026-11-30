import { randomUUID } from 'node:crypto';
import type { ErpContext } from '@erp/contracts';
import { asTenant, connect, urls } from '@erp/testing';
import { Pool, type Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertNoOpenTenantTx, TenantConnectionProvider, TenantContextError } from './tenant-connection';

// One connection, so every run() reuses the same physical session, as under PgBouncer.
const pool = new Pool({ connectionString: urls.app, max: 1 });
const provider = new TenantConnectionProvider(pool);
let migrator: Client;
const A = randomUUID();
const B = randomUUID();

function ctx(tenantId: string, isolationMode: 'shared' | 'dedicated' = 'shared'): ErpContext {
  return {
    v: 1, requestId: 'r', issuedAt: 0, expiresAt: 1,
    subject: { userId: 'u', username: 'u' },
    tenant: { tenantId, isolationMode, status: 'active', features: [], permissions: [], scopes: {} },
  };
}

beforeAll(async () => {
  migrator = await connect(urls.migrator);
  for (const t of [A, B]) {
    await asTenant(migrator, t, () => migrator.query('INSERT INTO platform.tenant (id, name) VALUES ($1, $2)', [t, t]));
  }
});

afterAll(async () => {
  for (const t of [A, B]) {
    await asTenant(migrator, t, () => migrator.query('DELETE FROM platform.tenant WHERE id = $1', [t]));
  }
  await migrator?.end();
  await pool.end();
});

const tenantIds = (db: { query: Pool['query'] }) =>
  db.query('SELECT id FROM platform.tenant').then((r) => r.rows.map((x) => x.id));

describe('TenantConnectionProvider', () => {
  it('scopes queries to the context tenant', async () => {
    expect(await provider.run(ctx(A), tenantIds)).toEqual([A]);
    expect(await provider.run(ctx(B), tenantIds)).toEqual([B]);
  });

  it('leaves no tenant set on the connection afterwards', async () => {
    await provider.run(ctx(A), tenantIds);
    expect(await tenantIds(pool)).toEqual([]);
  });

  it('rolls back and keeps the pool usable when fn throws', async () => {
    const boom = provider.run(ctx(A), async (db) => {
      await db.query("UPDATE platform.tenant SET name = 'changed' WHERE id = $1", [A]);
      throw new Error('boom');
    });
    await expect(boom).rejects.toThrow('boom');
    const names = await provider.run(ctx(A), (db) => db.query('SELECT name FROM platform.tenant'));
    expect(names.rows).toEqual([{ name: A }]);
  });

  it('a snapshot run is read-only and still scoped to the tenant', async () => {
    const seen = await provider.run(ctx(A), async (db) => (await db.query('SELECT id FROM platform.tenant')).rows, { snapshot: true });
    expect(seen).toEqual([{ id: A }]);
    await expect(provider.run(ctx(A), (db) => db.query("UPDATE platform.tenant SET name = 'x'"), { snapshot: true }))
      .rejects.toMatchObject({ code: '25006' }); // read_only_sql_transaction
  });

  it('denies a context without a tenant', async () => {
    const platform = { ...ctx(A), tenant: undefined, platform: { roles: ['support' as const] } };
    await expect(provider.run(platform, tenantIds)).rejects.toThrow(TenantContextError);
  });

  describe('admin data path', () => {
    const admin = (actingOnTenantId: string): ErpContext => ({
      ...ctx(A), tenant: undefined, requestId: randomUUID(), platform: { roles: ['support'], actingOnTenantId },
    });
    const logged = async (requestId: string) =>
      (await migrator.query('SELECT actor_id, roles, target_tenant_id FROM platform.admin_access_log WHERE request_id = $1', [requestId])).rows;

    it('reaches only the target tenant, and logs it', async () => {
      const c = admin(B);
      expect(await provider.run(c, tenantIds)).toEqual([B]);
      expect(await logged(c.requestId)).toEqual([{ actor_id: 'u', roles: ['support'], target_tenant_id: B }]);
    });

    it('keeps the log when the work fails', async () => {
      const c = admin(B);
      await expect(provider.run(c, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
      expect(await logged(c.requestId)).toHaveLength(1);
    });

    it('refuses an unknown tenant', async () => {
      await expect(provider.run(admin(randomUUID()), tenantIds)).rejects.toThrow(TenantContextError);
    });

    it('the log is append-only and unreadable as erp_app', async () => {
      for (const sql of ['SELECT * FROM platform.admin_access_log', 'DELETE FROM platform.admin_access_log']) {
        await expect(pool.query(sql)).rejects.toMatchObject({ code: '42501' });
      }
    });
  });

  describe('runForNewTenant', () => {
    const platform = (): ErpContext => ({ ...ctx(A), tenant: undefined, requestId: randomUUID(), platform: { roles: ['super-admin'] } });

    it('runs a platform user on the new tenant only, and logs it', async () => {
      const c = platform();
      const id = randomUUID();
      const seen = await provider.runForNewTenant(c, id, async (db) => {
        await db.query('INSERT INTO platform.tenant (id, name) VALUES ($1, $2)', [id, 'new']);
        return tenantIds(db);
      });
      expect(seen).toEqual([id]); // A and B stay invisible
      const log = await migrator.query('SELECT target_tenant_id FROM platform.admin_access_log WHERE request_id = $1', [c.requestId]);
      expect(log.rows).toEqual([{ target_tenant_id: id }]);
      await asTenant(migrator, id, () => migrator.query('DELETE FROM platform.tenant WHERE id = $1', [id]));
    });

    it('refuses a tenant user', async () => {
      await expect(provider.runForNewTenant(ctx(A), randomUUID(), tenantIds)).rejects.toThrow('only platform users create tenants');
    });

    it('refuses a tenant that already exists, before fn runs', async () => {
      let ran = false;
      await expect(provider.runForNewTenant(platform(), A, async () => { ran = true; }))
        .rejects.toThrow(new TenantContextError(`tenant ${A} already exists`));
      expect(ran).toBe(false);
    });
  });

  describe('nested checkout guard', () => {
    const nested = 'nested database checkout while a tenant transaction is open';

    it('refuses a tenant transaction opened inside another, and frees the connection', async () => {
      await expect(provider.run(ctx(A), () => provider.run(ctx(B), tenantIds))).rejects.toThrow(nested);
      expect(await provider.run(ctx(B), tenantIds)).toEqual([B]); // max: 1, so the outer connection was released
    });

    it('refuses a pool checkout inside a tenant transaction, but not before or after', async () => {
      expect(() => assertNoOpenTenantTx()).not.toThrow();
      await expect(provider.run(ctx(A), async () => assertNoOpenTenantTx())).rejects.toThrow(nested);
      expect(() => assertNoOpenTenantTx()).not.toThrow();
    });
  });

  it('refuses the dedicated branch until it is built', async () => {
    await expect(provider.run(ctx(A, 'dedicated'), tenantIds)).rejects.toThrow(TenantContextError);
  });
});
