import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Controller, Get, type INestApplication, type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { ErpContext } from '@erp/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { erpContextMiddleware, signContext } from './context';
import { ACCESS_AUDIT, type AccessAudit, RequireFeature, RequirePermission } from './access';

const SECRET = 'x'.repeat(32);

@Controller()
class Probe {
  @Get('gated') @RequireFeature('hr.employee') gated() { return { ok: true }; }
  @Get('unguarded-route') @RequireFeature('hr.employee') noMiddleware() { return { ok: true }; }
  @Get('perm') @RequirePermission('hr.employee.read') perm() { return { ok: true }; }
  // Both orders: the guard's check order must not depend on decorator order.
  @Get('both') @RequireFeature('hr.payroll') @RequirePermission('hr.payroll.read') both() { return { ok: true }; }
  @Get('both-reversed') @RequirePermission('hr.payroll.read') @RequireFeature('hr.payroll') reversed() { return { ok: true }; }
}

@Controller('class-gated')
@RequirePermission('hr.leave.approve')
class ClassGated {
  @Get() any() { return { ok: true }; }
}

// Records what the guard reports; `failing` makes the sink throw, as a database outage would.
const denials: string[] = [];
let failing = false;
const audit: AccessAudit = {
  async permissionDenied(ctx, permission) {
    if (failing) throw new Error('db down');
    denials.push(`${ctx.subject.userId}:${permission}`);
  },
};

@Module({ controllers: [Probe, ClassGated], providers: [{ provide: ACCESS_AUDIT, useValue: audit }] })
class ProbeModule implements NestModule {
  configure(c: MiddlewareConsumer) { c.apply(erpContextMiddleware([SECRET])).forRoutes('gated', 'perm', 'both', 'both-reversed', 'class-gated'); }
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
const tenant = (features: string[], status: 'active' | 'suspended' = 'active', permissions: string[] = []) => envelope({
  tenant: { tenantId: randomUUID(), isolationMode: 'shared', status, features, permissions, scopes: {} },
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

describe('@RequirePermission', () => {
  it('lets a user holding the permission through, on a handler or a whole controller', async () => {
    expect((await get('/perm', tenant([], 'active', ['hr.employee.read']))).status).toBe(200);
    expect((await get('/class-gated', tenant([], 'active', ['hr.leave.approve']))).status).toBe(200);
  });

  it('denies a user without it with PERMISSION_DENIED', async () => {
    expect(await get('/perm', tenant([], 'active', ['hr.employee.write']))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    expect(await get('/class-gated', tenant([]))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
  });

  it('denies a platform context, which holds no tenant permissions', async () => {
    const ctx = envelope({ platform: { roles: ['super-admin'], actingOnTenantId: randomUUID() } });
    expect(await get('/perm', ctx)).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
  });

  it('with both: no permission → PERMISSION_DENIED even when not entitled — the user never learns the feature exists', async () => {
    for (const path of ['/both', '/both-reversed']) {
      expect(await get(path, tenant([]))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      expect(await get(path, tenant([], 'active', ['hr.payroll.read']))).toEqual({ status: 403, code: 'FEATURE_NOT_ENTITLED' });
      expect((await get(path, tenant(['hr.payroll'], 'active', ['hr.payroll.read']))).status).toBe(200);
    }
  });

  it('tenant-admin grants no module permission: an admin without hr.payroll.read is denied', async () => {
    const admin = tenant(['hr.payroll'], 'active', []);
    admin.tenant!.admin = true;
    expect(await get('/both', admin)).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    admin.tenant!.permissions = ['hr.payroll.read'];
    expect((await get('/both', admin)).status).toBe(200); // only a role's permission opens it
  });

  it('refuses a malformed permission name at startup', () => {
    expect(() => RequirePermission('hr.employee')).toThrow();
    expect(() => RequirePermission('HR.employee.read')).toThrow();
  });
});

describe('denial audit', () => {
  it('records each permission denial before answering, and nothing for an allowed or feature-denied request', async () => {
    denials.length = 0;
    await get('/perm', tenant([], 'active', ['hr.employee.read']));
    await get('/both', tenant([], 'active', ['hr.payroll.read'])); // FEATURE_NOT_ENTITLED: not a permission denial
    expect(denials).toEqual([]);
    await get('/perm', tenant([]));
    expect(denials).toEqual(['u:hr.employee.read']);
  });

  it('a failing audit sink still denies — never a 500, never an allow', async () => {
    failing = true;
    try {
      expect(await get('/perm', tenant([]))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    } finally {
      failing = false;
    }
  });
});
