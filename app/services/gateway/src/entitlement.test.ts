import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Entitlement, entitlementKey, ErpContextSchema, permissionsKey, type UserPermissions } from '@erp/contracts';
import type Redis from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Core, coreClient, createRedis, EntitlementResolver, EntitlementUnavailable, mintTenantContext } from './entitlement';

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

const perms: UserPermissions = { permissions: ['hr.employee.read'], scopes: { 'hr.employee.read': 'department' } };

/** A fake platform-core that counts its calls. */
function core(answer: () => Promise<Entitlement | null>, permsAnswer: () => Promise<UserPermissions> = async () => perms) {
  const calls: string[] = [];
  const fetch: Core = {
    entitlement: async (c) => { calls.push(`e:${c.tenantId}`); return answer(); },
    permissions: async (c) => { calls.push(`p:${c.userId}`); return permsAnswer(); },
  };
  return { fetch, calls };
}

describe('entitlement resolution', () => {
  it('a miss asks platform-core once and caches with a TTL; the next request is one Redis read', async () => {
    const c = caller();
    const { fetch, calls } = core(async () => entitlement);
    const r = new EntitlementResolver(redis, fetch, 45);
    expect(await r.resolve(c)).toEqual(entitlement);
    expect(await r.resolve(c)).toEqual(entitlement);
    expect(calls).toEqual([`e:${c.tenantId}`]);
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
      expect(await coreClient(base, 's'.repeat(32)).entitlement(caller())).toBeNull();
      await expect(coreClient(`${base}/wrong`, 's'.repeat(32)).entitlement(caller())).rejects.toThrow('answered 404');
    } finally {
      server.close();
    }
  });

  it('a request reads both keys in one round-trip; each misses and is filled on its own', async () => {
    const c = caller();
    const { fetch, calls } = core(async () => entitlement);
    const r = new EntitlementResolver(redis, fetch);
    expect(await r.resolveRequest(c)).toEqual({ entitlement, permissions: perms });
    expect(calls.sort()).toEqual([`e:${c.tenantId}`, 'p:u']);
    expect(await redis.ttl(permissionsKey(c.tenantId, 'u'))).toBeGreaterThan(0);

    await r.resolveRequest(c);
    expect(calls).toHaveLength(2); // both cached now: no platform-core call

    await redis.del(permissionsKey(c.tenantId, 'u')); // e.g. a role change busted only this user
    await r.resolveRequest(c);
    expect(calls).toEqual([`e:${c.tenantId}`, 'p:u', 'p:u']); // only the permissions key was refetched
  });

  it('a request for an unknown tenant is null and caches nothing', async () => {
    const c = caller();
    expect(await new EntitlementResolver(redis, core(async () => null).fetch).resolveRequest(c)).toBeNull();
    expect(await redis.exists(entitlementKey(c.tenantId), permissionsKey(c.tenantId, 'u'))).toBe(0);
  });

  it('a request with Redis down resolves both from platform-core; with that down too it fails closed', async () => {
    expect(await new EntitlementResolver(down, core(async () => entitlement).fetch).resolveRequest(caller()))
      .toEqual({ entitlement, permissions: perms });
    const broken = core(async () => entitlement, async () => { throw new Error('ECONNREFUSED'); });
    await expect(new EntitlementResolver(down, broken.fetch).resolveRequest(caller())).rejects.toBeInstanceOf(EntitlementUnavailable);
  });

  it('mints a valid tenant envelope carrying the resolved features and permissions', () => {
    const ctx = mintTenantContext({ userId: 'u', username: 'u' }, randomUUID(), entitlement, perms);
    expect(ErpContextSchema.parse(ctx).tenant).toMatchObject({
      features: ['hr.employee'], status: 'active', permissions: ['hr.employee.read'], scopes: { 'hr.employee.read': 'department' },
    });
  });
});
