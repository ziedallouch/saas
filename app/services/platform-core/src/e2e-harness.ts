import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { ErpContext, PlatformRole } from '@erp/contracts';
import { signContext } from '@erp/nest-platform';
import { urls } from '@erp/testing';
import { afterAll, beforeAll } from 'vitest';

// The real HTTP path for e2e tests: signed envelope → middleware → controller → RLS as erp_app.

export const SECRET = 'test-secret-that-is-at-least-32-chars!';
process.env.ERP_DATABASE_URL = urls.app;
process.env.ERP_CTX_SECRETS = SECRET;

let app: INestApplication;
let base: string;

/** Call at the top of a test file: one app per file, closed after it. */
export function startApp() {
  beforeAll(async () => {
    const { AppModule } = await import('./app.module');
    app = await NestFactory.create(AppModule, { logger: false });
    await app.listen(0);
    base = await app.getUrl();
  });
  afterAll(async () => { await app?.close(); });
}

export const envelope = (rest: Partial<ErpContext>): ErpContext => ({
  v: 1, requestId: randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 30_000,
  subject: { userId: 'staff-1', username: 'staff' }, ...rest,
});
export const platform = (roles: PlatformRole[], actingOnTenantId?: string) => envelope({ platform: { roles, actingOnTenantId } });
export const tenant = (tenantId: string) => envelope({
  tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {} },
});

export async function call(method: string, path: string, ctx: ErpContext | null, body?: unknown, secret = SECRET) {
  const res = await fetch(base.replace('[::1]', 'localhost') + path, {
    method,
    headers: { 'content-type': 'application/json', ...(ctx ? signContext(ctx, secret) : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
