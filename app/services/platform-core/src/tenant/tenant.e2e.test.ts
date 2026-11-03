import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { ErpContext, PlatformRole } from '@erp/contracts';
import { signContext } from '@erp/nest-platform';
import { urls } from '@erp/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The real HTTP path: signed envelope → middleware → controller → provider → RLS as erp_app.

const SECRET = 'test-secret-that-is-at-least-32-chars!';
process.env.ERP_DATABASE_URL = urls.app;
process.env.ERP_CTX_SECRETS = SECRET;

let app: INestApplication;
let base: string;

beforeAll(async () => {
  const { AppModule } = await import('../app.module');
  app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(0);
  base = await app.getUrl();
});
afterAll(async () => { await app?.close(); });

const envelope = (rest: Partial<ErpContext>): ErpContext => ({
  v: 1, requestId: randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 30_000,
  subject: { userId: 'staff-1', username: 'staff' }, ...rest,
});
const platform = (roles: PlatformRole[], actingOnTenantId?: string) => envelope({ platform: { roles, actingOnTenantId } });
const tenant = (tenantId: string) => envelope({
  tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {} },
});

async function call(method: string, path: string, ctx: ErpContext | null, body?: unknown, secret = SECRET) {
  const res = await fetch(base.replace('[::1]', 'localhost') + path, {
    method,
    headers: { 'content-type': 'application/json', ...(ctx ? signContext(ctx, secret) : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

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
});
