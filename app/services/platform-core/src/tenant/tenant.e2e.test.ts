import { randomUUID } from 'node:crypto';
import type { PlatformRole } from '@erp/contracts';
import { dbNameFor } from '@erp/nest-platform';
import { asTenant, connect, urls } from '@erp/testing';
import { describe, expect, it } from 'vitest';
import { call, platform, startApp, tenant } from '../e2e-harness';

startApp();

async function newTenant(name = 'Acme') {
  const r = await call('POST', '/admin/tenants', platform(['super-admin']), { name });
  expect(r.status).toBe(201);
  return r.body.id as string;
}

const setStatus = (id: string, status: string, roles: PlatformRole[] = ['super-admin']) =>
  call('PUT', `/admin/tenants/${id}/status`, platform(roles, id), { status });

describe('context middleware', () => {
  it('rejects a request with no envelope, or one signed with another secret', async () => {
    for (const r of [await call('GET', '/tenant', null), await call('GET', '/tenant', tenant(randomUUID()), undefined, 'x'.repeat(40))]) {
      expect(r).toEqual({ status: 403, body: { error: { code: 'CONTEXT_INVALID', message: expect.any(String) } } });
    }
  });

  it('rejects an expired envelope', async () => {
    const old = { ...tenant(randomUUID()), issuedAt: 1, expiresAt: 2 };
    expect((await call('GET', '/tenant', old)).status).toBe(403);
  });
});

describe('tenant service', () => {
  it('a super-admin creates a tenant, which starts active and shared', async () => {
    const id = await newTenant('Acme');
    const r = await call('GET', `/admin/tenants/${id}`, platform(['support'], id));
    expect(r.body).toMatchObject({ id, name: 'Acme', status: 'active', isolationMode: 'shared' });
  });

  it('lists tenants for any staff role, and to no tenant user', async () => {
    const id = await newTenant('Listed');
    await setStatus(id, 'suspended');
    const r = await call('GET', '/admin/tenants', platform(['support']));
    expect(r.body).toContainEqual({ id, name: 'Listed', status: 'suspended', createdAt: expect.any(String), isolationMode: 'shared', dbServer: null, dbName: null });
    expect((await call('GET', '/admin/tenants', tenant(id))).status).toBe(403);
  });

  it('only a super-admin creates tenants', async () => {
    const r = await call('POST', '/admin/tenants', platform(['support-write']), { name: 'X' });
    expect(r).toMatchObject({ status: 403, body: { error: { code: 'PERMISSION_DENIED' } } });
    expect((await call('POST', '/admin/tenants', platform(['super-admin']), { name: ' ' })).status).toBe(400);
  });

  it('a tenant user sees its own tenant and cannot use admin routes', async () => {
    const id = await newTenant();
    expect((await call('GET', '/tenant', tenant(id))).body.id).toBe(id);
    expect((await call('GET', `/admin/tenants/${id}`, tenant(id))).status).toBe(403);
  });

  it('an admin route acts only on the tenant named in the envelope', async () => {
    const [a, b] = [await newTenant(), await newTenant()];
    expect((await call('GET', `/admin/tenants/${b}`, platform(['support'], a))).status).toBe(403);
  });

  it('walks the staged lifecycle and refuses skipped stages', async () => {
    const id = await newTenant();
    expect((await setStatus(id, 'soft_deleted')).status).toBe(409); // must be suspended first
    expect((await setStatus(id, 'suspended', ['support-write'])).body.status).toBe('suspended');
    expect((await setStatus(id, 'soft_deleted', ['support-write'])).status).toBe(403);
    expect((await setStatus(id, 'soft_deleted')).body.status).toBe('soft_deleted');
    expect((await setStatus(id, 'active')).status).toBe(409); // restore goes through suspended
    expect((await setStatus(id, 'suspended')).body.status).toBe('suspended');
    expect((await setStatus(id, 'active', ['support-write'])).body.status).toBe('active');
  });

  it('a tenant user cannot change its own status', async () => {
    const id = await newTenant();
    expect((await call('PUT', `/admin/tenants/${id}/status`, tenant(id), { status: 'suspended' })).status).toBe(403);
  });

  it('two concurrent status changes: exactly one wins', async () => {
    const id = await newTenant();
    const r = await Promise.all([setStatus(id, 'suspended'), setStatus(id, 'suspended')]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
  });

  it('a new tenant holds every system role with its permissions', async () => {
    const m = await connect(urls.migrator);
    try {
      // Read before creating: a parallel file may sync a new system role in between (it would then be seeded too).
      const want = (await m.query('SELECT name, ARRAY(SELECT unnest(permissions) ORDER BY 1) AS permissions FROM platform.system_role ORDER BY name')).rows;
      const id = await newTenant();
      const got = await asTenant(m, id, async () => (await m.query(`
        SELECT r.name, coalesce(array_agg(rp.permission ORDER BY rp.permission) FILTER (WHERE rp.id IS NOT NULL), '{}') AS permissions
        FROM platform.role r LEFT JOIN platform.role_permission rp ON rp.role_id = r.id
        WHERE r.is_system GROUP BY r.name ORDER BY r.name`)).rows);
      expect(want.length).toBeGreaterThan(0);
      expect(got).toEqual(expect.arrayContaining(want));
    } finally {
      await m.end();
    }
  });

  it('refuses to move a tenant into provisioning, and leaves it active', async () => {
    const id = await newTenant();
    expect((await setStatus(id, 'provisioning')).status).toBe(409);
    expect((await call('GET', `/admin/tenants/${id}`, platform(['support'], id))).body.status).toBe('active');
  });

  it('a super-admin creates a dedicated tenant: provisioning, its database named, no roles in the shared database', async () => {
    const r = await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'Dedi', isolationMode: 'dedicated' });
    expect(r).toMatchObject({ status: 201, body: { name: 'Dedi', status: 'provisioning', isolationMode: 'dedicated' } });
    const id = r.body.id as string;
    const m = await connect(urls.migrator);
    try {
      const listed = (await call('GET', '/admin/tenants', platform(['support']))).body.find((t: { id: string }) => t.id === id);
      expect(listed).toMatchObject({ status: 'provisioning', isolationMode: 'dedicated', dbServer: 'main', dbName: dbNameFor(id) });
      expect((await asTenant(m, id, () => m.query('SELECT 1 FROM platform.role'))).rowCount).toBe(0);
      expect((await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'X', isolationMode: 'other' })).status).toBe(400);
    } finally {
      await asTenant(m, id, () => m.query('DELETE FROM platform.tenant WHERE id = $1', [id]));
      await m.end();
    }
  });

  it('a dedicated tenant needs a database name, and shows its location in the directory', async () => {
    const m = await connect(urls.migrator);
    try {
      const insert = (id: string, name: string | null) => asTenant(m, id, () => m.query(
        "INSERT INTO platform.tenant (id, name, isolation_mode, db_server, db_name) VALUES ($1, 'D', 'dedicated', $3, $2)",
        [id, name, name && 'main']));
      await expect(insert(randomUUID(), null)).rejects.toThrow(/tenant_db_location_check/);
      const id = randomUUID();
      const dbName = 'erp_t_x' + id.slice(0, 8);
      await insert(id, dbName);
      const row = (await m.query('SELECT isolation_mode, db_server, db_name FROM platform.tenant_directory WHERE id = $1', [id])).rows[0];
      expect(row).toEqual({ isolation_mode: 'dedicated', db_server: 'main', db_name: dbName });
      await asTenant(m, id, () => m.query('DELETE FROM platform.tenant WHERE id = $1', [id]));
    } finally {
      await m.end();
    }
  });
});
