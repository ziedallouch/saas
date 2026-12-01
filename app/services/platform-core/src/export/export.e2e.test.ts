import { createHash, randomUUID } from 'node:crypto';
import type { ErpContext } from '@erp/contracts';
import { asTenant, connect, urls } from '@erp/testing';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, envelope, fetchRaw, platform, startApp } from '../e2e-harness';

startApp();

let db: Client;
beforeAll(async () => { db = await connect(urls.app); });
afterAll(async () => { await db?.end(); });

const newTenant = async () => (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'Acme' })).body.id as string;
const tenantUser = (tenantId: string, admin: boolean) => envelope({
  tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {}, admin },
});

/** Some tenant data: a user holding a role with a permission. */
async function seed(t: string) {
  await asTenant(db, t, async () => {
    const role = (await db.query("INSERT INTO platform.role (tenant_id, name) VALUES ($1, 'Clerk') RETURNING id", [t])).rows[0].id;
    await db.query("INSERT INTO platform.role_permission (tenant_id, role_id, permission) VALUES ($1, $2, 'hr.leave.read')", [t, role]);
    const user = randomUUID();
    await db.query("INSERT INTO platform.tenant_user (tenant_id, id, email, first_name, last_name) VALUES ($1, $2, $3, 'U', 'Ser')", [t, user, `${user}@acme.test`]);
    await db.query("INSERT INTO platform.user_role (tenant_id, user_id, role_id, scope) VALUES ($1, $2, $3, 'self')", [t, user, role]);
  });
}

async function download(path: string, ctx: ErpContext) {
  const res = await fetchRaw(path, ctx);
  const text = await res.text();
  return { status: res.status, type: res.headers.get('content-type'), text, lines: res.ok ? text.trim().split('\n').map((l) => JSON.parse(l)) : [] };
}

describe('per-tenant export', () => {
  it('a tenant-admin downloads every tenant table, parents first, with a verifiable trailer', async () => {
    const [t, other] = [await newTenant(), await newTenant()];
    await seed(t);
    await seed(other);
    const r = await download('/export', tenantUser(t, true));
    expect(r.status).toBe(200);
    expect(r.type).toContain('application/x-ndjson');

    const [header, ...rest] = r.lines;
    const trailer = rest.pop();
    expect(header).toMatchObject({ type: 'header', format: 'erp-tenant-export', version: 1, tenantId: t });
    // Discovered from metadata, in FK order: the tenant first, a role before what references it.
    const order = header.tables as string[];
    expect(order[0]).toBe('platform.tenant');
    expect(order.indexOf('platform.role')).toBeLessThan(order.indexOf('platform.role_permission'));
    expect(order.indexOf('platform.role')).toBeLessThan(order.indexOf('platform.user_role'));
    expect(order.indexOf('platform.tenant_user')).toBeLessThan(order.indexOf('platform.user_role'));

    // Only this tenant's rows — the other tenant was seeded identically.
    for (const { table, row } of rest) expect(table === 'platform.tenant' ? row.id : row.tenant_id).toBe(t);
    expect(trailer).toMatchObject({ type: 'trailer', rows: rest.length });
    // New tenants also hold every module's system roles; count what this tenant really has.
    const count = (table: string) => asTenant(db, t, async () => Number((await db.query(`SELECT count(*) FROM ${table}`)).rows[0].count));
    expect(trailer.counts).toMatchObject({
      'platform.tenant': 1, 'platform.role': await count('platform.role'), 'platform.role_permission': await count('platform.role_permission'), 'platform.user_role': 1, 'platform.tenant_user': 1,
    });

    // The hash covers every line before the trailer: evidence the file was not altered.
    const body = r.text.slice(0, r.text.lastIndexOf('{"type":"trailer"'));
    expect(trailer.sha256).toBe(createHash('sha256').update(body).digest('hex'));
  });

  it('only a tenant-admin, or a super-admin acting on that tenant', async () => {
    const t = await newTenant();
    expect((await download('/export', tenantUser(t, false))).status).toBe(403);
    expect((await download(`/admin/tenants/${t}/export`, platform(['support'], t))).status).toBe(403);
    const staff = await download(`/admin/tenants/${t}/export`, platform(['super-admin'], t));
    expect(staff.status).toBe(200);
    expect(staff.lines.at(-1)).toMatchObject({ type: 'trailer' });
  });
});
