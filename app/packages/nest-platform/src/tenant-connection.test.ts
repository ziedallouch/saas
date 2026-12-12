import { randomUUID } from 'node:crypto';
import type { ErpContext } from '@erp/contracts';
import { asTenant, connect, dropDatabase, lockDedicatedDbs, urls } from '@erp/testing';
import { Pool, type Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error plain .mjs without types
import { migrateDatabase } from '../../../scripts/lib/migrate-db.mjs';
import { assertNoOpenTenantTx, TenantConnectionProvider, TenantContextError } from './tenant-connection';
import { databaseUrl, dbNameFor } from './tenant-location';

// One connection, so every run() reuses the same physical session, as under PgBouncer.
const pool = new Pool({ connectionString: urls.app, max: 1 });
const provider = new TenantConnectionProvider(pool);
let migrator: Client;
const A = randomUUID();
const B = randomUUID();
// D is dedicated: its data lives in its own database, built here as the provisioning command would.
const D = randomUUID();
const X = randomUUID();
const dedicatedDb = dbNameFor(D);
const dedicatedPool = new Pool({ connectionString: databaseUrl(urls.app, dedicatedDb), max: 1 });
const routed = new TenantConnectionProvider(pool, () => dedicatedPool);

function ctx(tenantId: string, isolationMode: 'shared' | 'dedicated' = 'shared'): ErpContext {
  return {
    v: 1, requestId: 'r', issuedAt: 0, expiresAt: 1,
    subject: { userId: 'u', username: 'u' },
    tenant: { tenantId, isolationMode, status: 'active', features: [], permissions: [], scopes: {} },
  };
}

let unlockDbs: () => Promise<void>;
beforeAll(async () => {
  unlockDbs = await lockDedicatedDbs(); // waits for the other dedicated-database files (hook timeout below)
  migrator = await connect(urls.migrator);
  for (const t of [A, B]) {
    await asTenant(migrator, t, () => migrator.query('INSERT INTO platform.tenant (id, name) VALUES ($1, $2)', [t, t]));
  }
  const insertDedicated = (c: Client, t: string) => asTenant(c, t, () => c.query(
    "INSERT INTO platform.tenant (id, name, isolation_mode, db_server, db_name) VALUES ($1, $3, 'dedicated', 'main', $2)", [t, dbNameFor(t), t]));
  await insertDedicated(migrator, D);
  await migrator.query(`CREATE DATABASE ${dedicatedDb}`);
  const m = await connect(databaseUrl(urls.migrator, dedicatedDb));
  try {
    // The schemas and grants of dev/initdb/01-roles.sql; the roles themselves are cluster-wide.
    const initdb = readFileSync(join(__dirname, '../../../dev/initdb/01-roles.sql'), 'utf8');
    await m.query(initdb.split('\\connect erp')[1].split('\n').filter((l) => !l.startsWith('CREATE ROLE')).join('\n'));
    await migrateDatabase(m);
    for (const t of [D, X]) {
      await insertDedicated(m, t);
      await asTenant(m, t, () => m.query('INSERT INTO hr.department (tenant_id, name) VALUES ($1, $2)', [t, t === D ? 'D dept' : 'X dept']));
    }
  } finally { await m.end(); }
}, 300_000);

afterAll(async () => {
  for (const t of [A, B]) {
    await asTenant(migrator, t, () => migrator.query('DELETE FROM platform.tenant WHERE id = $1', [t]));
  }
  await asTenant(migrator, D, () => migrator.query('DELETE FROM platform.tenant WHERE id = $1', [D]));
  await dedicatedPool.end();
  await dropDatabase(migrator, dedicatedDb);
  await migrator?.end();
  await pool.end();
  await unlockDbs?.();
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

  it('routes by the tenant record, not the envelope', async () => {
    expect(await provider.run(ctx(A, 'dedicated'), tenantIds)).toEqual([A]);
  });

  it('refuses an unknown tenant', async () => {
    await expect(provider.run(ctx(randomUUID()), tenantIds)).rejects.toThrow(TenantContextError);
  });

  it('refuses a dedicated tenant when no dedicated pools are configured', async () => {
    await expect(provider.run(ctx(D), tenantIds)).rejects.toThrow('dedicated databases are not configured');
  });
});

describe('dedicated tenants', () => {
  const currentDb = (db: { query: Pool['query'] }) => db.query('SELECT current_database() AS d').then((r) => r.rows[0].d);

  it('routes a dedicated tenant to its own database', async () => {
    expect(await routed.run(ctx(D), currentDb)).toBe(dedicatedDb);
  });

  it('routes by the tenant record, not the envelope', async () => {
    expect(await routed.run(ctx(D, 'shared'), currentDb)).toBe(dedicatedDb);
  });

  it('runCentral stays on the shared database', async () => {
    expect(await routed.runCentral(ctx(D), currentDb)).toBe('erp');
  });

  it('keeps shared tenants on the shared database', async () => {
    expect(await routed.run(ctx(A), currentDb)).toBe('erp');
  });

  it('RLS is forced in the dedicated database', async () => {
    const names = await routed.run(ctx(D), (db) => db.query('SELECT name FROM hr.department'));
    expect(names.rows).toEqual([{ name: 'D dept' }]);
  });

  it('logs admin access centrally for a dedicated target, even when the work fails', async () => {
    const count = async () =>
      Number((await migrator.query('SELECT count(*) FROM platform.admin_access_log WHERE target_tenant_id = $1', [D])).rows[0].count);
    const before = await count();
    const admin: ErpContext = { ...ctx(A), tenant: undefined, requestId: randomUUID(), platform: { roles: ['support'], actingOnTenantId: D } };
    let reached = '';
    await expect(routed.run(admin, async (db) => {
      reached = await currentDb(db);
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect(reached).toBe(dedicatedDb);
    expect(await count()).toBe(before + 1);
  });

  it('nested checkout throws across pools', async () => {
    await expect(routed.runCentral(ctx(D), () => routed.run(ctx(D), currentDb))).rejects.toThrow('nested database checkout');
  });

  it('unknown tenant is refused', async () => {
    await expect(routed.run(ctx(randomUUID()), currentDb)).rejects.toThrow(TenantContextError);
  });
});
