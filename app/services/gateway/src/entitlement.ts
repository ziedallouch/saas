import { randomUUID } from 'node:crypto';
import { Entitlement, entitlementKey, type ErpContext } from '@erp/contracts';
import { signContext } from '@erp/nest-platform';
import Redis from 'ioredis';

// Gateway entitlement resolution (Server_Architecture §4.1 step 6, §5): one Redis read per
// request; on a miss, or with Redis down, ask erp-platform-core and write back with a TTL.
// Both unavailable → EntitlementUnavailable (503 at the gateway), never a permissive default.
//
// shortcut: reads only the entitlement key. The permission resolution task adds
// tenant:{id}:user:{uid}:perms to the same read as a pipeline — still one round-trip.

export class EntitlementUnavailable extends Error {}

export interface Caller { tenantId: string; userId: string; requestId: string }
/** null: platform-core does not know this tenant — deny, do not cache. */
export type FetchEntitlement = (caller: Caller) => Promise<Entitlement | null>;

/** Fails fast when Redis is down instead of queueing commands until it returns. */
export const createRedis = (url: string) =>
  new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 1000 });

export class EntitlementResolver {
  // TTL 30–60s is the safety net; event-driven invalidation on subscription change is the mechanism.
  constructor(private readonly redis: Redis, private readonly fromCore: FetchEntitlement, private readonly ttlSeconds = 45) {}

  async resolve(caller: Caller): Promise<Entitlement | null> {
    const key = entitlementKey(caller.tenantId);
    const cached = await this.redis.get(key).catch(() => null); // Redis down reads as a miss
    if (cached) {
      // A value that does not parse is treated as a miss and overwritten, never trusted.
      const hit = Entitlement.safeParse(safeJson(cached));
      if (hit.success) return hit.data;
    }
    let fresh: Entitlement | null;
    try {
      fresh = await this.fromCore(caller);
      if (fresh) fresh = Entitlement.parse(fresh);
    } catch (e) {
      throw new EntitlementUnavailable(`entitlement unavailable for tenant ${caller.tenantId}: ${(e as Error).message}`);
    }
    if (fresh) await this.redis.set(key, JSON.stringify(fresh), 'EX', this.ttlSeconds).catch(() => {});
    return fresh;
  }
}

const safeJson = (s: string) => { try { return JSON.parse(s); } catch { return null; } };

/** The fallback: GET /entitlement on erp-platform-core, as the caller's tenant. */
export function coreEntitlement(baseUrl: string, secret: string): FetchEntitlement {
  return async ({ tenantId, userId, requestId }) => {
    const now = Date.now();
    // Bootstrap envelope: grants nothing (no features, no permissions). The route reads the
    // truth from the database under RLS for this tenant and ignores these fields.
    const ctx: ErpContext = {
      v: 1, requestId, issuedAt: now, expiresAt: now + 30_000, subject: { userId, username: '' },
      tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {} },
    };
    const res = await fetch(`${baseUrl}/entitlement`, { headers: signContext(ctx, secret), signal: AbortSignal.timeout(2000) });
    // Only our own NOT_FOUND means "unknown tenant"; a bare 404 (wrong URL, missing route)
    // is a broken dependency and must surface as 503, not as a quiet deny.
    if (res.status === 404 && (await res.json().catch(() => null))?.error?.code === 'NOT_FOUND') return null;
    if (!res.ok) throw new Error(`platform-core answered ${res.status}`);
    return res.json();
  };
}

/**
 * The envelope forwarded downstream for a tenant user. shortcut: permissions and scopes are
 * empty until the permission resolution layer exists, so every @RequirePermission denies.
 */
export function mintTenantContext(
  subject: { userId: string; username: string }, tenantId: string, e: Entitlement, requestId = randomUUID(), now = Date.now(),
): ErpContext {
  return {
    v: 1, requestId, issuedAt: now, expiresAt: now + 30_000, subject,
    tenant: { tenantId, isolationMode: e.isolationMode, status: e.status, features: e.features, permissions: [], scopes: {} },
  };
}
