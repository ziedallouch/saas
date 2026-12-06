import { randomUUID } from 'node:crypto';
import { permissionsKey } from '@erp/contracts';
import { asTenant, connect, urls } from '@erp/testing';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, envelope, platform, REDIS_URL, startApp } from '../e2e-harness';
import { syncManifestOn as syncManifest } from '../modules/catalog/infrastructure/catalog.repository.drizzle';
import { createRedis } from '../shared/infrastructure/entitlement-cache';

startApp();

let db: Client;
let redis: ReturnType<typeof createRedis>;
const M = `m${randomUUID().slice(0, 8)}`; // declares the permissions roles are built from
beforeAll(async () => {
  db = await connect(urls.app);
  const mod = (await db.query('INSERT INTO platform.module (code, name) VALUES ($1, $1) RETURNING id', [M])).rows[0].id;
  await db.query("INSERT INTO platform.permission (module_id, code) SELECT $1, unnest($2::text[])", [mod, ['leave.read', 'leave.approve', 'payroll.read'].map((p) => `${M}.${p}`)]);
  redis = createRedis(REDIS_URL);
  await new Promise((ok) => redis.once('ready', ok));
});
afterAll(async () => { await db?.end(); redis?.disconnect(); });

async function newTenant() {
  return (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'T' })).body.id as string;
}
// New tenants also get every module's system roles; these tests are about custom ones.
const custom = (r: { body: { isSystem: boolean }[] }) => r.body.filter((x) => !x.isSystem);
const user = (tenantId: string, admin: boolean, permissions: string[] = []) => envelope({
  tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions, scopes: {}, admin },
});

describe('tenant custom roles', () => {
  it('a tenant-admin creates, lists, edits and deletes roles composed from permissions', async () => {
    const t = await newTenant();
    const admin = user(t, true);
    const made = await call('POST', '/roles', admin, { name: 'Leave approver', permissions: [`${M}.leave.read`, `${M}.leave.approve`, `${M}.leave.read`] });
    expect(made).toMatchObject({ status: 201, body: { name: 'Leave approver', isSystem: false, permissions: [`${M}.leave.approve`, `${M}.leave.read`] } });

    const id = made.body.id;
    const edited = await call('PUT', `/roles/${id}`, admin, { name: 'Approver', permissions: [`${M}.leave.approve`] });
    expect(edited.body).toMatchObject({ id, name: 'Approver', permissions: [`${M}.leave.approve`] });
    expect(custom(await call('GET', '/roles', admin))).toEqual([edited.body]);

    expect((await call('DELETE', `/roles/${id}`, admin)).status).toBe(204);
    expect(custom(await call('GET', '/roles', admin))).toEqual([]);
  });

  it('lists every active catalog permission as grantable, even one no role holds', async () => {
    const r = await call('GET', '/roles/permissions', user(await newTenant(), true));
    expect(r.status).toBe(200);
    expect(r.body).toEqual(expect.arrayContaining([`${M}.leave.read`, `${M}.leave.approve`, `${M}.payroll.read`]));
  });

  it('only a tenant-admin — not a user holding permissions, not platform staff', async () => {
    const t = await newTenant();
    expect((await call('GET', '/roles', user(t, false, [`${M}.leave.approve`]))).status).toBe(403);
    expect((await call('GET', '/roles/permissions', user(t, false, [`${M}.leave.approve`]))).status).toBe(403);
    expect((await call('POST', '/roles', platform(['super-admin'], t), { name: 'X', permissions: [] })).status).toBe(403);
  });

  it('refuses duplicate names, malformed permissions, and system roles', async () => {
    const t = await newTenant();
    const admin = user(t, true);
    await call('POST', '/roles', admin, { name: 'Manager', permissions: [] });
    expect((await call('POST', '/roles', admin, { name: 'Manager', permissions: [] })).status).toBe(409);
    expect((await call('POST', '/roles', admin, { name: 'Bad', permissions: ['hr.leave'] })).status).toBe(400);
    const undeclared = await call('POST', '/roles', admin, { name: 'Bad', permissions: [`${M}.leave.read`, `${M}.salary.read`] });
    expect(undeclared).toMatchObject({ status: 400, body: { error: { message: `unknown or deprecated permissions: ${M}.salary.read` } } });

    const system = await asTenant(db, t, async () => (await db.query(
      "INSERT INTO platform.role (tenant_id, name, is_system) VALUES ($1, 'HR default', true) RETURNING id", [t],
    )).rows[0].id);
    expect((await call('PUT', `/roles/${system}`, admin, { name: 'Mine', permissions: [] })).status).toBe(409);
    expect((await call('DELETE', `/roles/${system}`, admin)).status).toBe(409);
  });

  it('another tenant\'s role is not found', async () => {
    const [a, b] = [await newTenant(), await newTenant()];
    const id = (await call('POST', '/roles', user(a, true), { name: 'R', permissions: [] })).body.id;
    expect((await call('PUT', `/roles/${id}`, user(b, true), { name: 'Stolen', permissions: [`${M}.payroll.read`] })).status).toBe(404);
    expect((await call('DELETE', `/roles/${id}`, user(b, true))).status).toBe(404);
  });

  it('editing or deleting a role busts its members\' cached permissions, and only theirs', async () => {
    const t = await newTenant();
    const admin = user(t, true);
    const id = (await call('POST', '/roles', admin, { name: 'R', permissions: [`${M}.leave.read`] })).body.id;
    const [member, bystander] = [randomUUID(), randomUUID()];
    await asTenant(db, t, async () => {
      await db.query("INSERT INTO platform.tenant_user (tenant_id, id, email, first_name, last_name) VALUES ($1, $2, $3, 'M', 'Ember')", [t, member, `${member}@t.test`]);
      await db.query("INSERT INTO platform.user_role (tenant_id, user_id, role_id, scope) VALUES ($1, $2, $3, 'self')", [t, member, id]);
    });
    const seed = () => redis.mset(permissionsKey(t, member), 'stale', permissionsKey(t, bystander), 'stale');

    await seed();
    await call('PUT', `/roles/${id}`, admin, { name: 'R', permissions: [`${M}.leave.approve`] });
    expect([await redis.exists(permissionsKey(t, member)), await redis.exists(permissionsKey(t, bystander))]).toEqual([0, 1]);

    await seed();
    await call('DELETE', `/roles/${id}`, admin);
    expect(await redis.exists(permissionsKey(t, member))).toBe(0);
  });
});

describe('system roles', () => {
  it('a new tenant gets every module\'s default roles, frozen, with their permissions', async () => {
    const S = `m${randomUUID().slice(0, 8)}`;
    const c = await connect(urls.migrator);
    try {
      await c.query('BEGIN');
      await syncManifest(c, {
        module: S, name: 'HR', features: [{ code: `${S}.leave`, name: 'Leave' }],
        permissions: [`${S}.leave.read`, `${S}.leave.approve`],
        roles: [
          { name: `${S} Employee`, permissions: [`${S}.leave.read`] },
          { name: `${S} Manager`, permissions: [`${S}.leave.read`, `${S}.leave.approve`] },
        ],
      });
      await c.query('COMMIT');
    } finally { await c.end(); }

    const t = await newTenant();
    const admin = user(t, true);
    const mine = (await call('GET', '/roles', admin)).body.filter((r: { name: string }) => r.name.startsWith(S));
    expect(mine).toEqual([
      expect.objectContaining({ name: `${S} Employee`, isSystem: true, permissions: [`${S}.leave.read`] }),
      expect.objectContaining({ name: `${S} Manager`, isSystem: true, permissions: [`${S}.leave.approve`, `${S}.leave.read`] }),
    ]);
    expect((await call('PUT', `/roles/${mine[0].id}`, admin, { name: 'Mine', permissions: [] })).status).toBe(409);
  });
});
