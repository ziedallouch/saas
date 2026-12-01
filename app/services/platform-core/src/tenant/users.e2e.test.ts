import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { permissionsKey } from '@erp/contracts';
import { asTenant, connect, urls } from '@erp/testing';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, envelope, platform, REDIS_URL, startApp } from '../e2e-harness';
import { createRedis } from '../shared/infrastructure/entitlement-cache';

// A fake Keycloak admin API: groups under /tenants, users with their group, credentials,
// enabled flag and logouts. The real one is checked by hand (docs/CURRENT_STATE.md).
interface FakeUser { username: string; email: string; firstName: string; lastName: string; enabled: boolean; groups: string[]; credentials: unknown[]; roles: string[] }
const groups = new Map<string, string>(); // name → id
const users = new Map<string, FakeUser>();
const logouts: string[] = [];
const fake: Server = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const p = new URL(req.url!, 'http://x').pathname.replace('/admin/realms/erp', '');
  const json = (v: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
  const created = (path: string) => { res.writeHead(201, { location: `http://x/admin/realms/erp${path}` }); res.end(); };
  let m: RegExpMatchArray | null;
  if (p === '/realms/erp/protocol/openid-connect/token') return json({ access_token: 't' });
  if (req.headers.authorization !== 'Bearer t') return json({}, 401);
  if (p === '/group-by-path/tenants') return json({ id: 'root' });
  if ((m = p.match(/^\/group-by-path\/tenants\/(.+)$/))) return json({ id: groups.get(m[1]) });
  if (p === '/groups/root/children') {
    const { name } = JSON.parse(body);
    if (groups.has(name)) return json({}, 409);
    groups.set(name, `g-${name}`);
    return created(`/groups/g-${name}`);
  }
  if (p === '/users' && req.method === 'POST') {
    const u = JSON.parse(body);
    if ([...users.values()].some((x) => x.username === u.username || x.email === u.email)) return json({}, 409);
    const id = randomUUID();
    users.set(id, { ...u, groups: u.groups.map((g: string) => groups.get(g.split('/').pop()!)), roles: [] });
    return created(`/users/${id}`);
  }
  if ((m = p.match(/^\/users\/([^/]+)$/)) && req.method === 'GET') {
    const { username, email, firstName, lastName, enabled } = users.get(m[1])!;
    return json({ id: m[1], username, email, firstName, lastName, enabled });
  }
  if ((m = p.match(/^\/users\/([^/]+)$/)) && req.method === 'PUT') {
    // Like the declarative user profile: a representation missing required attributes is refused.
    const u = JSON.parse(body);
    if (!u.email || !u.firstName || !u.lastName) return json({ errorMessage: 'missing attributes' }, 400);
    Object.assign(users.get(m[1])!, u);
    return json({}, 204);
  }
  if ((m = p.match(/^\/users\/([^/]+)\/logout$/))) { logouts.push(m[1]); return json({}, 204); }
  json({}, 404);
});
beforeAll(async () => {
  await new Promise<void>((ok) => fake.listen(0, '127.0.0.1', ok));
  process.env.ERP_KEYCLOAK_URL = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
  process.env.ERP_KEYCLOAK_SECRET = 'fake';
});
afterAll(() => { fake.close(); });

const newTenant = async () => (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'T' })).body.id as string;
const as = (tenantId: string, admin: boolean) => envelope({
  tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {}, admin },
});
const s = randomUUID().slice(0, 8);
const ada = { email: `ada-${s}@acme.test`, firstName: 'Ada', lastName: 'Lovelace', password: 'temporary1' };

describe('tenant users', () => {
  startApp();
  let db: Client;
  let redis: ReturnType<typeof createRedis>;
  beforeAll(async () => {
    db = await connect(urls.app);
    redis = createRedis(REDIS_URL);
    await new Promise((ok) => redis.once('ready', ok));
  });
  afterAll(async () => { await db?.end(); redis?.disconnect(); });

  it('is tenant-admin only, on every route', async () => {
    const t = await newTenant();
    const user = as(t, false);
    expect((await call('GET', '/users', user)).status).toBe(403);
    expect((await call('POST', '/users', user, ada)).status).toBe(403);
    expect((await call('PUT', `/users/${randomUUID()}/status`, user, { status: 'disabled' })).status).toBe(403);
    expect((await call('GET', '/users', platform(['super-admin'], t))).status).toBe(403);
  });

  it('an admin adds, lists, disables and re-enables a user; another tenant sees and changes nothing', async () => {
    const [t, other] = [await newTenant(), await newTenant()];
    const admin = as(t, true);

    const made = await call('POST', '/users', admin, ada);
    expect(made).toMatchObject({ status: 201, body: { email: ada.email, firstName: 'Ada', lastName: 'Lovelace', status: 'active', roles: [] } });
    const id = made.body.id as string;
    expect(users.get(id)).toMatchObject({
      username: ada.email, email: ada.email, enabled: true, groups: [`g-${t}`], roles: [],
      credentials: [{ type: 'password', value: ada.password, temporary: true }],
    });

    expect((await call('POST', '/users', admin, ada))).toMatchObject({ status: 409, body: { error: { code: 'CONFLICT' } } });
    expect((await call('POST', '/users', admin, { ...ada, email: 'x', password: 'short' })).status).toBe(400);

    const list = await call('GET', '/users', admin);
    expect(list).toMatchObject({ status: 200, body: [made.body] });

    // Cross-tenant attempts: the other tenant's admin neither sees Ada nor changes her.
    expect((await call('GET', '/users', as(other, true))).body).toEqual([]);
    expect((await call('PUT', `/users/${id}/status`, as(other, true), { status: 'disabled' }))).toMatchObject({ status: 404, body: { error: { code: 'NOT_FOUND' } } });
    expect(users.get(id)!.enabled).toBe(true);

    await redis.set(permissionsKey(t, id), 'stale');
    const off = await call('PUT', `/users/${id}/status`, admin, { status: 'disabled' });
    expect(off).toMatchObject({ status: 200, body: { id, status: 'disabled' } });
    expect(users.get(id)).toMatchObject({ enabled: false, email: ada.email, firstName: 'Ada', lastName: 'Lovelace' });
    expect(logouts).toContain(id);
    expect(await redis.exists(permissionsKey(t, id))).toBe(0);

    const on = await call('PUT', `/users/${id}/status`, admin, { status: 'active' });
    expect(on).toMatchObject({ status: 200, body: { id, status: 'active' } });
    expect(users.get(id)!.enabled).toBe(true);
  });

  it('an admin cannot change their own status', async () => {
    const t = await newTenant();
    const made = (await call('POST', '/users', as(t, true), { ...ada, email: `self-${s}@acme.test` })).body;
    const self = envelope({ subject: { userId: made.id, username: "self" }, tenant: { tenantId: t, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {}, admin: true } });
    expect(await call('PUT', `/users/${made.id}/status`, self, { status: 'disabled' })).toMatchObject({ status: 409, body: { error: { code: 'CONFLICT' } } });
    expect(users.get(made.id)!.enabled).toBe(true);
  });

  it('lists each user with their roles, ordered by last then first name', async () => {
    const t = await newTenant();
    const admin = as(t, true);
    const zed = (await call('POST', '/users', admin, { ...ada, email: `zed-${s}@acme.test`, firstName: 'Zed', lastName: 'Adams' })).body;
    const amy = (await call('POST', '/users', admin, { ...ada, email: `amy-${s}@acme.test`, firstName: 'Amy', lastName: 'Adams' })).body;
    const role = await asTenant(db, t, async () => {
      const r = (await db.query("INSERT INTO platform.role (tenant_id, name) VALUES ($1, 'Clerk') RETURNING id", [t])).rows[0].id;
      await db.query("INSERT INTO platform.user_role (tenant_id, user_id, role_id, scope) VALUES ($1, $2, $3, 'department')", [t, zed.id, r]);
      return r;
    });
    const list = (await call('GET', '/users', admin)).body;
    expect(list.map((u: { id: string }) => u.id)).toEqual([amy.id, zed.id]);
    expect(list[1].roles).toEqual([{ roleId: role, roleName: 'Clerk', scope: 'department' }]);
  });

  it('a role can only go to a known user of the same tenant (composite FK)', async () => {
    const [t, other] = [await newTenant(), await newTenant()];
    const foreign = (await call('POST', '/users', as(other, true), { ...ada, email: `fk-${s}@acme.test` })).body.id;
    await expect(asTenant(db, t, async () => {
      const r = (await db.query("INSERT INTO platform.role (tenant_id, name) VALUES ($1, 'R') RETURNING id", [t])).rows[0].id;
      await db.query("INSERT INTO platform.user_role (tenant_id, user_id, role_id, scope) VALUES ($1, $2, $3, 'self')", [t, foreign, r]);
    })).rejects.toMatchObject({ code: '23503' });
  });

  it('disables the Keycloak user when our row cannot be written', async () => {
    const t = await newTenant();
    const email = `dup-${s}@acme.test`;
    // Our table already holds the email (e.g. the user was removed in the Keycloak console).
    await asTenant(db, t, () => db.query(
      "INSERT INTO platform.tenant_user (tenant_id, id, email, first_name, last_name) VALUES ($1, $2, $3, 'Old', 'Row')", [t, randomUUID(), email],
    ));
    const r = await call('POST', '/users', as(t, true), { ...ada, email });
    expect(r).toMatchObject({ status: 409, body: { error: { code: 'CONFLICT' } } });
    const [orphan] = [...users.values()].filter((u) => u.email === email);
    expect(orphan.enabled).toBe(false);
  });

  describe('roles', () => {
    const asUser = (tenantId: string, userId: string) => envelope({
      subject: { userId, username: 'u' },
      tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {}, admin: false },
    });
    const roleId = async (admin: ReturnType<typeof as>, name: string) =>
      (await call('GET', '/roles', admin)).body.find((r: { name: string }) => r.name === name).id as string;
    const setup = async () => {
      const t = await newTenant();
      const admin = as(t, true);
      const id = (await call('POST', '/users', admin, { ...ada, email: `r-${randomUUID()}@acme.test` })).body.id as string;
      return { t, admin, id, hr: await roleId(admin, 'HR Manager') };
    };

    it("assigns, replaces and clears a user's roles; the user then holds the permissions; the cache is busted", async () => {
      const { t, admin, id, hr } = await setup();
      await redis.set(permissionsKey(t, id), 'stale');
      const put = await call('PUT', `/users/${id}/roles`, admin, { roles: [{ roleId: hr, scope: 'tenant' }] });
      expect(put).toMatchObject({ status: 200, body: [{ roleId: hr, roleName: 'HR Manager', scope: 'tenant' }] });
      expect(await redis.exists(permissionsKey(t, id))).toBe(0);
      expect((await call('GET', '/users', admin)).body[0].roles).toEqual(put.body);
      const perms = (await call('GET', '/permissions', asUser(t, id))).body;
      expect(perms.scopes['hr.employee.read']).toBe('tenant');

      expect(await call('PUT', `/users/${id}/roles`, admin, { roles: [] })).toMatchObject({ status: 200, body: [] });
      expect((await call('GET', '/permissions', asUser(t, id))).body).toEqual({ permissions: [], scopes: {} });
    });

    it('refuses non-admins, unknown users, foreign roles and bad bodies, changing nothing', async () => {
      const { t, admin, id, hr } = await setup();
      const other = await newTenant();
      const foreignRole = await roleId(as(other, true), 'HR Manager');
      await call('PUT', `/users/${id}/roles`, admin, { roles: [{ roleId: hr, scope: 'self' }] });

      expect((await call('PUT', `/users/${id}/roles`, as(t, false), { roles: [] })).status).toBe(403);
      expect((await call('PUT', `/users/${randomUUID()}/roles`, admin, { roles: [] })).status).toBe(404);
      // Another tenant's admin cannot touch this tenant's user.
      expect((await call('PUT', `/users/${id}/roles`, as(other, true), { roles: [] })).status).toBe(404);
      expect(await call('PUT', `/users/${id}/roles`, admin, { roles: [{ roleId: foreignRole, scope: 'tenant' }] }))
        .toMatchObject({ status: 404, body: { error: { code: 'NOT_FOUND' } } });
      expect((await call('PUT', `/users/${id}/roles`, admin, { roles: [{ roleId: hr, scope: 'self' }, { roleId: hr, scope: 'tenant' }] })).status).toBe(400);
      expect((await call('PUT', `/users/${id}/roles`, admin, { roles: [{ roleId: hr, scope: 'galaxy' }] })).status).toBe(400);
      expect((await call('GET', '/users', admin)).body[0].roles).toEqual([{ roleId: hr, roleName: 'HR Manager', scope: 'self' }]);
    });

    it('a disabled user resolves to no permissions; re-enabled, they are back', async () => {
      const { t, admin, id, hr } = await setup();
      await call('PUT', `/users/${id}/roles`, admin, { roles: [{ roleId: hr, scope: 'tenant' }] });
      await call('PUT', `/users/${id}/status`, admin, { status: 'disabled' });
      expect((await call('GET', '/permissions', asUser(t, id))).body).toEqual({ permissions: [], scopes: {} });
      await call('PUT', `/users/${id}/status`, admin, { status: 'active' });
      expect((await call('GET', '/permissions', asUser(t, id))).body.scopes['hr.employee.read']).toBe('tenant');
    });
  });
});
