import { randomUUID } from 'node:crypto';
import { Entitlement, entitlementKey, type ErpContext, permissionsKey, UserPermissions } from '@erp/contracts';
import { signContext } from '@erp/nest-platform';
import Redis from 'ioredis';
import type { z } from 'zod';

// Gateway resolution (Server_Architecture §4.1 step 6, §5): one Redis round-trip per
// request for two keys — the tenant's entitlement and the user's permissions. Each key
// misses independently (they bust on different events); a miss, or Redis down, asks
// erp-platform-core and writes back with a TTL. Platform-core unavailable on a miss →
// EntitlementUnavailable (503 at the gateway), never a permissive default.

export class EntitlementUnavailable extends Error {}

export interface Caller { tenantId: string; userId: string; requestId: string }

/** erp-platform-core, as the gateway sees it. entitlement() → null: unknown tenant — deny, do not cache. */
export interface Core {
  entitlement(c: Caller): Promise<Entitlement | null>;
  permissions(c: Caller): Promise<UserPermissions>;
}

/** Fails fast when Redis is down instead of queueing commands until it returns. */
export const createRedis = (url: string) =>
  new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 1000 });

const safeJson = (s: string) => { try { return JSON.parse(s); } catch { return null; } };

export class EntitlementResolver {
  // TTL 30–60s is the safety net; event-driven invalidation is the mechanism.
  constructor(private readonly redis: Redis, private readonly core: Core, private readonly ttlSeconds = 45) {}

  /** Tenant entitlement only — for the scheduler, which has no user (jobContext). */
  async resolve(caller: Caller): Promise<Entitlement | null> {
    const key = entitlementKey(caller.tenantId);
    const cached = await this.redis.get(key).catch(() => null); // Redis down reads as a miss
    const e = await this.fill(cached, Entitlement, () => this.core.entitlement(caller));
    if (e.fetched && e.value) await this.redis.set(key, JSON.stringify(e.value), 'EX', this.ttlSeconds).catch(() => {});
    return e.value;
  }

  /** Both keys for an HTTP request, in one round-trip. null: unknown tenant. */
  async resolveRequest(caller: Caller): Promise<{ entitlement: Entitlement; permissions: UserPermissions } | null> {
    const keys = [entitlementKey(caller.tenantId), permissionsKey(caller.tenantId, caller.userId)] as const;
    const [ce, cp] = await this.redis.mget(...keys).catch(() => [null, null]);
    const [e, p] = await Promise.all([
      this.fill(ce, Entitlement, () => this.core.entitlement(caller)),
      this.fill(cp, UserPermissions, () => this.core.permissions(caller)),
    ]);
    if (!e.value || !p.value) return null;
    const write = this.redis.multi();
    if (e.fetched) write.set(keys[0], JSON.stringify(e.value), 'EX', this.ttlSeconds);
    if (p.fetched) write.set(keys[1], JSON.stringify(p.value), 'EX', this.ttlSeconds);
    if (e.fetched || p.fetched) await write.exec().catch(() => {}); // write-back is best effort
    return { entitlement: e.value, permissions: p.value };
  }

  private async fill<T>(cached: string | null, schema: z.ZodType<T>, fetch: () => Promise<T | null>) {
    if (cached) {
      // A value that does not parse is treated as a miss and overwritten, never trusted.
      const hit = schema.safeParse(safeJson(cached));
      if (hit.success) return { value: hit.data as T | null, fetched: false };
    }
    try {
      const fresh = await fetch();
      return { value: fresh === null ? null : schema.parse(fresh), fetched: true };
    } catch (e) {
      throw new EntitlementUnavailable(`platform-core unavailable: ${(e as Error).message}`);
    }
  }
}

/** The fallback: GET /entitlement and GET /permissions on erp-platform-core, as the caller. */
export function coreClient(baseUrl: string, secret: string): Core {
  const get = async (path: string, { tenantId, userId, requestId }: Caller) => {
    const now = Date.now();
    // Bootstrap envelope: grants nothing (no features, no permissions). Both routes read the
    // truth from the database under RLS for this tenant and ignore these fields.
    const ctx: ErpContext = {
      v: 1, requestId, issuedAt: now, expiresAt: now + 30_000, subject: { userId, username: '' },
      tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {} },
    };
    return fetch(`${baseUrl}${path}`, { headers: signContext(ctx, secret), signal: AbortSignal.timeout(2000) });
  };
  const ok = async (res: Response) => {
    if (!res.ok) throw new Error(`platform-core answered ${res.status}`);
    return res.json();
  };
  return {
    async entitlement(c) {
      const res = await get('/entitlement', c);
      // Only our own NOT_FOUND means "unknown tenant"; a bare 404 (wrong URL, missing route)
      // is a broken dependency and must surface as 503, not as a quiet deny.
      if (res.status === 404 && (await res.json().catch(() => null))?.error?.code === 'NOT_FOUND') return null;
      return ok(res);
    },
    async permissions(c) {
      return ok(await get('/permissions', c));
    },
  };
}

/** The envelope forwarded downstream for a tenant user. admin: the token carries Keycloak `tenant-admin`. */
export function mintTenantContext(
  subject: { userId: string; username: string }, tenantId: string, e: Entitlement, p: UserPermissions,
  admin = false, requestId = randomUUID(), now = Date.now(),
): ErpContext {
  return {
    v: 1, requestId, issuedAt: now, expiresAt: now + 30_000, subject,
    tenant: {
      tenantId, isolationMode: e.isolationMode, status: e.status, features: e.features,
      permissions: p.permissions, scopes: p.scopes, departmentId: p.departmentId, employeeId: p.employeeId, admin,
    },
  };
}
