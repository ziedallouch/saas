import { randomUUID } from 'node:crypto';
import { asTenant, connect, urls } from '@erp/testing';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, envelope, platform, startApp } from '../e2e-harness';

startApp();

let db: Client;
beforeAll(async () => { db = await connect(urls.app); });
afterAll(async () => { await db?.end(); });

async function newTenant() {
  return (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'T' })).body.id as string;
}

/** A role with these permissions, given to the user at this scope — written as erp_app under RLS. */
async function grant(tenantId: string, userId: string, scope: string, permissions: string[]) {
  await asTenant(db, tenantId, async () => {
    const role = (await db.query(
      "INSERT INTO platform.role (tenant_id, name) VALUES (current_setting('app.tenant_id')::uuid, $1) RETURNING id", [randomUUID()],
    )).rows[0].id;
    for (const p of permissions) {
      await db.query("INSERT INTO platform.role_permission (tenant_id, role_id, permission) VALUES (current_setting('app.tenant_id')::uuid, $1, $2)", [role, p]);
    }
    await db.query("INSERT INTO platform.tenant_user (tenant_id, id, email, first_name, last_name) VALUES (current_setting('app.tenant_id')::uuid, $1, $2, 'U', 'Ser') ON CONFLICT DO NOTHING", [userId, `${userId}@t.test`]);
    await db.query("INSERT INTO platform.user_role (tenant_id, user_id, role_id, scope) VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3)", [userId, role, scope]);
  });
}

// The gateway's bootstrap envelope: no permissions in it. The route must not echo them.
const asUser = (tenantId: string, userId: string) => envelope({
  subject: { userId, username: 'u' },
  tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: ['hr.payroll.read'], scopes: {} },
});

describe('permission resolution', () => {
  it('unions the user\'s roles and keeps the most permissive scope per permission', async () => {
    const [t, u] = [await newTenant(), randomUUID()];
    await grant(t, u, 'self', ['hr.employee.read', 'hr.leave.request']);
    await grant(t, u, 'department', ['hr.employee.read', 'hr.leave.approve']);
    const r = await call('GET', '/permissions', asUser(t, u));
    expect(r.body).toEqual({
      permissions: ['hr.employee.read', 'hr.leave.approve', 'hr.leave.request'],
      scopes: { 'hr.employee.read': 'department', 'hr.leave.approve': 'department', 'hr.leave.request': 'self' },
    });
  });

  it('counts only roles in the caller\'s tenant, and never the envelope\'s own list', async () => {
    const [a, b, u] = [await newTenant(), await newTenant(), randomUUID()];
    await grant(a, u, 'tenant', ['hr.employee.read']);
    expect((await call('GET', '/permissions', asUser(b, u))).body).toEqual({ permissions: [], scopes: {} });
  });

  it('a principal that is not a Keycloak user holds nothing', async () => {
    const t = await newTenant();
    expect((await call('GET', '/permissions', asUser(t, 'system:job:x'))).body).toEqual({ permissions: [], scopes: {} });
  });
});
