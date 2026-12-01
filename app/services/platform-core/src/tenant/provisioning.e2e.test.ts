import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { connect, urls } from '@erp/testing';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlatformRole } from '@erp/contracts';
import { call, envelope, platform, startApp } from '../e2e-harness';

// A fake Keycloak admin API holding just enough state: groups under /tenants, users with
// their groups and realm roles. The real one is checked by hand (docs/CURRENT_STATE.md).
const groups = new Map<string, string>(); // name → id
const users = new Map<string, { username: string; groups: string[]; roles: string[] }>();
// Vitest runs sibling hooks in parallel, so each step nests one level deeper: the fake must
// listen before AppModule reads ERP_KEYCLOAK_URL, and the app before the pack is built.
const fake: Server = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const url = new URL(req.url!, 'http://x');
  const p = url.pathname.replace('/admin/realms/erp', '');
  const json = (v: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
  const created = (path: string) => { res.writeHead(201, { location: `http://x/admin/realms/erp${path}` }); res.end(); };
  let m: RegExpMatchArray | null;
  if (p === '/realms/erp/protocol/openid-connect/token') return json({ access_token: 't' });
  if (req.headers.authorization !== 'Bearer t') return json({}, 401);
  if (p === '/group-by-path/tenants') return json({ id: 'root' });
  if ((m = p.match(/^\/group-by-path\/tenants\/(.+)$/))) return json({ id: groups.get(m[1]) });
  if (p === '/groups/root/children') {
    const { name, attributes } = JSON.parse(body);
    if (groups.has(name)) return json({}, 409);
    expect(attributes).toEqual({ tenant_id: [name] });
    groups.set(name, `g-${name}`);
    return created(`/groups/g-${name}`);
  }
  if (p === '/users' && req.method === 'GET') {
    return json([...users].filter(([, u]) => u.username === url.searchParams.get('username')).map(([id]) => ({ id })));
  }
  if (p === '/users') {
    const u = JSON.parse(body);
    const id = randomUUID();
    users.set(id, { username: u.username, groups: u.groups.map((g: string) => groups.get(g.split('/').pop()!)), roles: [] });
    return created(`/users/${id}`);
  }
  if ((m = p.match(/^\/users\/([^/]+)\/groups$/))) return json(users.get(m[1])!.groups.map((id) => ({ id })));
  if ((m = p.match(/^\/users\/([^/]+)\/groups\/(.+)$/))) { users.get(m[1])!.groups.push(m[2]); return json({}, 204); }
  if (p === '/roles/tenant-admin') return json({ id: 'r1', name: 'tenant-admin' });
  if ((m = p.match(/^\/users\/([^/]+)\/role-mappings\/realm$/))) {
    const u = users.get(m[1])!;
    if (req.method === 'GET') return json(u.roles.map((name) => ({ name })));
    u.roles.push(...JSON.parse(body).map((r: { name: string }) => r.name));
    return json({}, 204);
  }
  json({}, 404);
});
beforeAll(async () => {
  await new Promise<void>((ok) => fake.listen(0, '127.0.0.1', ok));
  process.env.ERP_KEYCLOAK_URL = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
  process.env.ERP_KEYCLOAK_SECRET = 'fake';
});
afterAll(() => { fake.close(); });

let db: Client;
const s = randomUUID().slice(0, 8);
const feature = `v${s}.employee`;
let packVersionId: string;

const provision = (adminEmail: string, version = packVersionId, roles: PlatformRole[] = ['super-admin']) =>
  call('POST', '/admin/tenants/provision', platform(roles), { name: 'Globex', packVersionId: version, adminEmail });

describe('tenant provisioning', () => {
  startApp();
  describe('with a published pack', () => {
    beforeAll(async () => {
      db = await connect(urls.app);
      const m = (await db.query('INSERT INTO platform.module (code, name) VALUES ($1, $1) RETURNING id', [`v${s}`])).rows[0].id;
      await db.query('INSERT INTO platform.feature (module_id, code, name) VALUES ($1, $2, $2)', [m, feature]);
      const pack = (await call('POST', '/admin/packs', platform(['product-admin']), { code: `v${s}`, name: 'P', billingCycle: 'monthly' })).body;
      packVersionId = pack.versions.at(-1).id;
      await call('PUT', `/admin/pack-versions/${packVersionId}/features`, platform(['product-admin']), { features: [feature] });
      await call('PUT', `/admin/pack-versions/${packVersionId}/price`, platform(['pricing-admin']), { price: '30.00', currency: 'EUR' });
      expect((await call('POST', `/admin/pack-versions/${packVersionId}/publish`, platform(['product-admin']))).status).toBe(200);
    });
    afterAll(async () => { await db?.end(); });

    it('creates the tenant, its subscription, its Keycloak group and a tenant-admin in it', async () => {
      const r = await provision(` Admin-${s}@Globex.test `);
      expect(r.status).toBe(201);
      const { tenant, subscription, admin } = r.body;
      expect(tenant).toMatchObject({ name: 'Globex', status: 'active' });
      expect(subscription.pack.versionId).toBe(packVersionId);
      expect(admin).toEqual({ userId: expect.any(String), username: `admin-${s}@globex.test`, created: true });
      expect(users.get(admin.userId)).toEqual({ username: admin.username, groups: [`g-${tenant.id}`], roles: ['tenant-admin'] });
      // ...and their tenant_user row, so the tenant's users list shows them.
      const asAdmin = envelope({ tenant: { tenantId: tenant.id, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {}, admin: true } });
      const listed = [{ id: admin.userId, email: admin.username, firstName: `admin-${s}`, lastName: '', status: 'active', roles: [] }];
      expect((await call('GET', '/users', asAdmin)).body).toMatchObject(listed);

      // Retrying the Keycloak step changes nothing.
      const again = await call('POST', `/admin/tenants/${tenant.id}/admin-user`, platform(['super-admin'], tenant.id), { email: admin.username });
      expect(again).toMatchObject({ status: 201, body: { userId: admin.userId, created: false } });
      expect(users.get(admin.userId)!.groups).toEqual([`g-${tenant.id}`]);
      expect((await call('GET', '/users', asAdmin)).body).toMatchObject(listed); // no second row
    });

    it('refuses a user who is staff or belongs to another tenant, naming the tenant it created', async () => {
      users.set('staff-user', { username: `staff-${s}@erp.test`, groups: [], roles: ['support'] });
      const staff = await provision(`staff-${s}@erp.test`);
      expect(staff).toMatchObject({ status: 409, body: { error: { code: 'CONFLICT' } } });
      expect(staff.body.error.message).toMatch(/^tenant [0-9a-f-]{36} created; tenant-admin user failed/);
      expect(users.get('staff-user')!.roles).toEqual(['support']);

      const first = (await provision(`owner-${s}@globex.test`)).body;
      const other = await provision(`owner-${s}@globex.test`);
      expect(other.status).toBe(409);
      expect(users.get(first.admin.userId)!.groups).toEqual([`g-${first.tenant.id}`]);
    });

    it('stops at an unsellable pack before touching Keycloak', async () => {
      const before = users.size;
      const r = await provision(`late-${s}@globex.test`, randomUUID());
      expect(r).toMatchObject({ status: 409, body: { error: { code: 'CONFLICT' } } });
      expect(r.body.error.message).toMatch(/created; subscription failed/);
      expect(users.size).toBe(before);
    });

    it('is super-admin only, and validates the email', async () => {
      expect((await provision(`x-${s}@globex.test`, packVersionId, ['support-write'])).status).toBe(403);
      expect((await provision('not-an-email')).status).toBe(400);
    });
  });
});
