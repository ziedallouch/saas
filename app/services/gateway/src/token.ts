import { createPublicKey, type KeyObject, verify } from 'node:crypto';
import { PlatformRole } from '@erp/contracts';
import { z } from 'zod';

// Keycloak token validation at the gateway (Server_Architecture §4.1 steps 1–5): signature
// against locally cached JWKS, iss/aud/exp/nbf, then the identity invariant — a token carries
// a tenant_id XOR a platform role. Any failure is TokenRejected (401). No per-request call to
// Keycloak: the JWKS is fetched once and refreshed only for an unknown kid, rate limited.

/** 401. security: the "both tenant_id and platform role" case — audit it at security level. */
export class TokenRejected extends Error {
  constructor(message: string, readonly security = false) { super(message); }
}

export type Identity =
  | { kind: 'tenant'; userId: string; username: string; tenantId: string; admin: boolean }
  | { kind: 'platform'; userId: string; username: string; roles: PlatformRole[] };

export interface TokenVerifierOptions {
  issuer: string;
  audience: string;
  /** Keycloak's certs endpoint, or a stub in tests. Its failure propagates as-is (503, not 401). */
  jwks: () => Promise<{ keys: Jwk[] }>;
  refreshIntervalMs?: number;
  clockSkewSeconds?: number;
  now?: () => number;
}

/** The global JsonWebKey type has no kid; Keycloak's certs always carry one. */
export type Jwk = JsonWebKey & { kid?: string };

export const jwksFromUrl = (url: string) => async () => {
  const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
  if (!res.ok) throw new Error(`JWKS endpoint answered ${res.status}`);
  return res.json() as Promise<{ keys: Jwk[] }>;
};

const Claims = z.object({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number(),
  nbf: z.number().optional(),
  typ: z.literal('Bearer'), // Keycloak access token; an ID or refresh token is not a credential here
  sub: z.string().min(1),
  preferred_username: z.string().optional(),
  tenant_id: z.unknown().optional(),
  realm_access: z.object({ roles: z.array(z.string()) }).optional(),
});

const part = (s: string) => {
  try { return JSON.parse(Buffer.from(s, 'base64url').toString('utf8')); } catch { return null; }
};

export class TokenVerifier {
  private keys = new Map<string, KeyObject>();
  private lastRefresh = -Infinity;
  private refreshing: Promise<void> | null = null;

  constructor(private readonly o: TokenVerifierOptions) {}

  async verify(authorization: string | undefined): Promise<Identity> {
    const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(authorization ?? '')?.[1];
    if (!token) throw new TokenRejected('missing bearer token');
    const [h, p, s] = token.split('.');

    const header = part(h);
    // Pinned: never let the token choose the algorithm (alg:none, HS256-with-public-key).
    if (header?.alg !== 'RS256' || typeof header.kid !== 'string') throw new TokenRejected('unsupported token header');
    const key = await this.key(header.kid);
    if (!verify('RSA-SHA256', Buffer.from(`${h}.${p}`), key, Buffer.from(s, 'base64url'))) {
      throw new TokenRejected('bad signature');
    }

    const parsed = Claims.safeParse(part(p));
    if (!parsed.success) throw new TokenRejected('malformed claims');
    const c = parsed.data;
    const now = (this.o.now ?? Date.now)() / 1000;
    const skew = this.o.clockSkewSeconds ?? 30;
    if (c.iss !== this.o.issuer) throw new TokenRejected('wrong issuer');
    if (![c.aud].flat().includes(this.o.audience)) throw new TokenRejected('wrong audience');
    if (c.exp <= now - skew) throw new TokenRejected('expired');
    if (c.nbf !== undefined && c.nbf > now + skew) throw new TokenRejected('not yet valid');

    const realmRoles = c.realm_access?.roles ?? [];
    // Keycloak adds default roles (offline_access, default-roles-*); only ours count.
    const roles = realmRoles.filter((r): r is PlatformRole => PlatformRole.safeParse(r).success);
    const hasTenant = c.tenant_id !== undefined && c.tenant_id !== '' && c.tenant_id !== null;
    const who = { userId: c.sub, username: c.preferred_username ?? '' };

    if (hasTenant && roles.length) throw new TokenRejected('token carries both tenant_id and a platform role', true);
    if (roles.length) return { kind: 'platform', ...who, roles };
    if (!hasTenant) throw new TokenRejected('token carries neither tenant_id nor a platform role');
    // An array (user in two tenant groups) or a non-uuid is a provisioning fault: deny.
    const tenantId = z.string().uuid().safeParse(c.tenant_id);
    if (!tenantId.success) throw new TokenRejected('tenant_id is not a single uuid');
    return { kind: 'tenant', ...who, tenantId: tenantId.data, admin: realmRoles.includes('tenant-admin') };
  }

  private async key(kid: string): Promise<KeyObject> {
    const now = (this.o.now ?? Date.now)();
    if (!this.keys.has(kid) && now - this.lastRefresh >= (this.o.refreshIntervalMs ?? 60_000)) {
      // One refresh in flight at a time; concurrent unknown-kid requests share it.
      this.refreshing ??= this.refresh(now).finally(() => { this.refreshing = null; });
      await this.refreshing;
    }
    const k = this.keys.get(kid);
    if (!k) throw new TokenRejected('unknown signing key');
    return k;
  }

  private async refresh(now: number) {
    this.lastRefresh = now; // set before the fetch: a failing endpoint is not hammered either
    const { keys } = await this.o.jwks();
    const next = new Map<string, KeyObject>();
    for (const jwk of keys) {
      // Skip encryption keys and anything not RSA; one bad key must not drop the others.
      if (jwk.kty !== 'RSA' || typeof jwk.kid !== 'string' || (jwk.use && jwk.use !== 'sig')) continue;
      try { next.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' })); } catch { /* malformed key */ }
    }
    this.keys = next;
  }
}
