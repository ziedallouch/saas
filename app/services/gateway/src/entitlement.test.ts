import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Entitlement, entitlementKey, ErpContextSchema } from '@erp/contracts';
import type Redis from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { coreEntitlement, createRedis, EntitlementResolver, EntitlementUnavailable, mintTenantContext, type FetchEntitlement } from './entitlement';

// Real Redis (dev/docker-compose.yml, CI service). Fails rather than skips when it is missing.
const REDIS = process.env.ERP_TEST_REDIS_URL ?? 'redis://127.0.0.1:56379';

let redis: Redis;
let down: Redis; // nothing listens on port 1
beforeAll(async () => {
  redis = createRedis(REDIS);
  // No offline queue: commands fail until connected, so wait (and fail loudly if Redis is absent).
  await new Promise((ok, fail) => { redis.once('ready', ok); redis.once('error', fail); });
  down =createRedis('redis://127.0.0.1:1'); down.on('error', () => {}); });
afterAll(() => { redis?.disconnect(); down?.disconnect(); });

const entitlement: Entitlement = { features: ['hr.employee'], status: 'active', isolationMode: 'shared', packVersion: randomUUID() };
const caller = () => ({ tenantId: randomUUID(), userId: 'u', requestId: 'r' });

function core(answer: () => Promise<Entitlement | null>) {
  const calls: string[] = [];
  const fetch: FetchEntitlement = async (c) => { calls.push(c.tenantId); return answer(); };
  return { fetch, calls };
}

describe('entitlement resolution', () => {
  it('a miss asks platform-core once and caches with a TTL; the next request is one Redis read', async () => {
    const c = caller();
    const { fetch, calls } = core(async () => entitlement);
    const r = new EntitlementResolver(redis, fetch, 45);
    expect(await r.resolve(c)).toEqual(entitlement);
    expect(await r.resolve(c)).toEqual(entitlement);
    expect(calls).toEqual([c.tenantId]);
    const ttl = await redis.ttl(entitlementKey(c.tenantId));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(45);
  });

  it('a corrupt or wrong-shaped cache value is a miss, and is overwritten', async () => {
    for (const bad of ['{not json', JSON.stringify({ ...entitlement, features: ['NOT A FEATURE'] })]) {
      const c = caller();
      await redis.set(entitlementKey(c.tenantId), bad);
      const { fetch, calls } = core(async () => entitlement);
      expect(await new EntitlementResolver(redis, fetch).resolve(c)).toEqual(entitlement);
      expect(calls).toHaveLength(1);
      expect(JSON.parse((await redis.get(entitlementKey(c.tenantId)))!)).toEqual(entitlement);
    }
  });

  it('with Redis down it resolves from platform-core', async () => {
    const { fetch, calls } = core(async () => entitlement);
    expect(await new EntitlementResolver(down, fetch).resolve(caller())).toEqual(entitlement);
    expect(calls).toHaveLength(1);
  });

  it('with Redis and platform-core both down it fails closed', async () => {
    const { fetch } = core(async () => { throw new Error('ECONNREFUSED'); });
    await expect(new EntitlementResolver(down, fetch).resolve(caller())).rejects.toBeInstanceOf(EntitlementUnavailable);
  });

  it('refuses an answer from platform-core that breaks the schema', async () => {
    const { fetch } = core(async () => ({ ...entitlement, status: 'whatever' }) as never);
    await expect(new EntitlementResolver(redis, fetch).resolve(caller())).rejects.toBeInstanceOf(EntitlementUnavailable);
  });

  it('an unknown tenant resolves to null and is not cached', async () => {
    const c = caller();
    const { fetch } = core(async () => null);
    expect(await new EntitlementResolver(redis, fetch).resolve(c)).toBeNull();
    expect(await redis.exists(entitlementKey(c.tenantId))).toBe(0);
  });

  it('platform-core fallback: only its own NOT_FOUND means unknown tenant; a bare 404 is unavailable', async () => {
    const server = createServer((req, res) => {
      const ours = req.url === '/entitlement';
      res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify(ours ? { error: { code: 'NOT_FOUND' } } : { message: 'Cannot GET' }));
    }).listen(0);
    await once(server, 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect(await coreEntitlement(base, 's'.repeat(32))(caller())).toBeNull();
      await expect(coreEntitlement(`${base}/wrong`, 's'.repeat(32))(caller())).rejects.toThrow('answered 404');
    } finally {
      server.close();
    }
  });

  it('mints a valid tenant envelope carrying the resolved features', () => {
    const ctx = mintTenantContext({ userId: 'u', username: 'u' }, randomUUID(), entitlement);
    expect(ErpContextSchema.parse(ctx).tenant).toMatchObject({ features: ['hr.employee'], status: 'active', permissions: [] });
  });
});
