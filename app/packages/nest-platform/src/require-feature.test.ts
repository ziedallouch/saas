import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Controller, Get, type INestApplication, type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { ErpContext } from '@erp/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { erpContextMiddleware, signContext } from './context';
import { RequireFeature } from './require-feature';

const SECRET = 'x'.repeat(32);

@Controller()
class Probe {
  @Get('gated') @RequireFeature('hr.employee') gated() { return { ok: true }; }
  @Get('unguarded-route') @RequireFeature('hr.employee') noMiddleware() { return { ok: true }; }
}

@Module({ controllers: [Probe] })
class ProbeModule implements NestModule {
  configure(c: MiddlewareConsumer) { c.apply(erpContextMiddleware([SECRET])).forRoutes('gated'); }
}

let app: INestApplication;
let base: string;
beforeAll(async () => {
  app = await NestFactory.create(ProbeModule, { logger: false });
  await app.listen(0);
  base = (await app.getUrl()).replace('[::1]', 'localhost');
});
afterAll(async () => { await app?.close(); });

const now = Date.now();
const envelope = (rest: Partial<ErpContext>): ErpContext => ({
  v: 1, requestId: 'r', issuedAt: now, expiresAt: now + 30_000, subject: { userId: 'u', username: 'u' }, ...rest,
});
const tenant = (features: string[], status: 'active' | 'suspended' = 'active') => envelope({
  tenant: { tenantId: randomUUID(), isolationMode: 'shared', status, features, permissions: [], scopes: {} },
});

async function get(path: string, ctx?: ErpContext) {
  const res = await fetch(base + path, { headers: ctx ? signContext(ctx, SECRET) : {} });
  return { status: res.status, code: (await res.json()).error?.code };
}

describe('@RequireFeature', () => {
  it('lets an active tenant with the feature through', async () => {
    expect((await get('/gated', tenant(['hr.employee', 'hr.leave']))).status).toBe(200);
  });

  it('denies a tenant without the feature with FEATURE_NOT_ENTITLED, never PERMISSION_DENIED', async () => {
    expect(await get('/gated', tenant(['hr.leave']))).toEqual({ status: 403, code: 'FEATURE_NOT_ENTITLED' });
  });

  it('denies an inactive tenant even when the feature is listed', async () => {
    expect(await get('/gated', tenant(['hr.employee'], 'suspended'))).toEqual({ status: 403, code: 'TENANT_INACTIVE' });
  });

  it('denies a platform context, which carries no tenant features', async () => {
    const ctx = envelope({ platform: { roles: ['super-admin'], actingOnTenantId: randomUUID() } });
    expect(await get('/gated', ctx)).toEqual({ status: 403, code: 'FEATURE_NOT_ENTITLED' });
  });

  it('absent context denies: no envelope, or a route the middleware does not cover', async () => {
    expect(await get('/gated')).toEqual({ status: 403, code: 'CONTEXT_INVALID' });
    expect(await get('/unguarded-route', tenant(['hr.employee']))).toEqual({ status: 403, code: 'CONTEXT_INVALID' });
  });

  it('refuses a malformed feature code at startup', () => {
    expect(() => RequireFeature('HR.Employee')).toThrow();
    expect(() => RequireFeature('hr')).toThrow();
  });
});
