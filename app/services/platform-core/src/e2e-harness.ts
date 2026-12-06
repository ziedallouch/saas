import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import type { ErpContext, PlatformRole } from '@erp/contracts';
import { signContext } from '@erp/nest-platform';
import { urls } from '@erp/testing';
import { afterAll, beforeAll } from 'vitest';

// The real HTTP path for e2e tests: signed envelope → middleware → controller → RLS as erp_app.

export const SECRET = 'test-secret-that-is-at-least-32-chars!';
process.env.ERP_DATABASE_URL = urls.app;
process.env.ERP_CTX_SECRETS = SECRET;
export const REDIS_URL = process.env.ERP_TEST_REDIS_URL ?? 'redis://127.0.0.1:56379';
process.env.ERP_REDIS_URL = REDIS_URL;

let app: INestApplication;
let base: string;

/** A tenant login for employee links (the SQL lives in @erp/testing, the SQL allowlist). */
export { insertLogin as login } from '@erp/testing';

/** Call at the top of a test file: one app per file, closed after it. */
export function startApp() {
  beforeAll(async () => {
    const { AppModule } = await import('./app.module');
    app = await NestFactory.create(AppModule, { logger: false });
    await app.listen(0);
    // No offline queue: a cache bust before Redis is connected would only log. Tests check busts.
    const redis = app.get(Redis);
    if (redis.status !== 'ready') await new Promise((ok, fail) => { redis.once('ready', ok); redis.once('error', fail); });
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
  const text = await res.text(); // a 204 has no body
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/** The raw response, for bodies that are not one JSON document (exports). */
export const fetchRaw = (path: string, ctx: ErpContext) =>
  fetch(base.replace('[::1]', 'localhost') + path, { headers: signContext(ctx, SECRET) });
