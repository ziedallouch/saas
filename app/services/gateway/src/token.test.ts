import { createHmac, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TokenRejected, TokenVerifier } from './token';

const ISS = 'https://keycloak.erp.lan/realms/erp';
const AUD = 'erp-gateway';
const NOW = 1_800_000_000_000;

const pair = (kid: string) => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { kid, privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' } };
};
const k1 = pair('k1');
const k2 = pair('k2');

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(claims: Record<string, unknown>, key = k1, header: Record<string, unknown> = {}) {
  const body = `${b64({ alg: 'RS256', typ: 'JWT', kid: key.kid, ...header })}.${b64({
    iss: ISS, aud: ['account', AUD], exp: NOW / 1000 + 300, typ: 'Bearer', sub: randomUUID(), preferred_username: 'amel',
    realm_access: { roles: ['offline_access', 'default-roles-erp'] }, ...claims,
  })}`;
  return `Bearer ${body}.${sign('RSA-SHA256', Buffer.from(body), key.privateKey).toString('base64url')}`;
}

function verifier(keys = [k1.jwk], opts: { now?: () => number } = {}) {
  let fetches = 0;
  const v = new TokenVerifier({
    issuer: ISS, audience: AUD, now: opts.now ?? (() => NOW),
    jwks: async () => { fetches++; return { keys }; },
  });
  return { v, fetches: () => fetches };
}

const rejected = async (p: Promise<unknown>, message: string | RegExp, security = false) => {
  const err = await p.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(TokenRejected);
  expect(err.message).toMatch(message);
  expect(err.security).toBe(security);
};

const tenantId = randomUUID();

describe('gateway token validation', () => {
  it('a tenant token yields the tenant identity; tenant-admin is read from realm roles', async () => {
    const { v } = verifier();
    expect(await v.verify(token({ tenant_id: tenantId, sub: 'u1' }))).toEqual(
      { kind: 'tenant', userId: 'u1', username: 'amel', tenantId, admin: false });
    expect(await v.verify(token({ tenant_id: tenantId, realm_access: { roles: ['tenant-admin'] } })))
      .toMatchObject({ kind: 'tenant', admin: true });
  });

  it('a platform token yields only the platform roles, Keycloak defaults dropped', async () => {
    const { v } = verifier();
    expect(await v.verify(token({ realm_access: { roles: ['offline_access', 'support', 'pricing-admin'] } })))
      .toMatchObject({ kind: 'platform', roles: ['support', 'pricing-admin'] });
  });

  it('missing or empty tenant_id with no platform role is rejected (fail closed)', async () => {
    const { v } = verifier();
    await rejected(v.verify(token({})), /neither/);
    await rejected(v.verify(token({ tenant_id: '' })), /neither/);
    await rejected(v.verify(token({ tenant_id: null })), /neither/);
  });

  it('tenant_id together with a platform role is rejected and flagged for the security audit', async () => {
    const { v } = verifier();
    await rejected(v.verify(token({ tenant_id: tenantId, realm_access: { roles: ['super-admin'] } })), /both/, true);
  });

  it('a tenant_id that is not one uuid is rejected', async () => {
    const { v } = verifier();
    await rejected(v.verify(token({ tenant_id: [tenantId, randomUUID()] })), /single uuid/);
    await rejected(v.verify(token({ tenant_id: 'acme' })), /single uuid/);
  });

  it('rejects a missing header, bad signature, wrong alg, wrong iss/aud/typ, expired and not-yet-valid', async () => {
    const { v } = verifier();
    await rejected(v.verify(undefined), /missing/);
    await rejected(v.verify('Basic abc'), /missing/);
    const good = token({ tenant_id: tenantId });
    const [h, p, s] = good.slice(7).split('.');
    await rejected(v.verify(`Bearer ${h}.${b64({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), tenant_id: randomUUID() })}.${s}`), /signature/);
    await rejected(v.verify(token({ tenant_id: tenantId }, k1, { alg: 'none' })), /header/);
    // HS256 signed with the public key as the secret: the classic algorithm-confusion forgery.
    const hsBody = `${b64({ alg: 'HS256', kid: 'k1' })}.${p}`;
    const hs = createHmac('sha256', JSON.stringify(k1.jwk)).update(hsBody).digest('base64url');
    await rejected(v.verify(`Bearer ${hsBody}.${hs}`), /header/);
    await rejected(v.verify(token({ tenant_id: tenantId, iss: 'https://evil/realms/erp' })), /issuer/);
    await rejected(v.verify(token({ tenant_id: tenantId, aud: 'account' })), /audience/);
    await rejected(v.verify(token({ tenant_id: tenantId, typ: 'ID' })), /malformed/);
    await rejected(v.verify(token({ tenant_id: tenantId, exp: NOW / 1000 - 31 })), /expired/);
    await rejected(v.verify(token({ tenant_id: tenantId, nbf: NOW / 1000 + 31 })), /not yet/);
    await rejected(v.verify(token({ tenant_id: tenantId }, pair('k1'))), /signature/); // right kid, wrong key
  });

  it('JWKS is fetched once and reused; an unknown kid refreshes, but at most once per interval', async () => {
    let now = NOW;
    const keys = [k1.jwk];
    const { v, fetches } = verifier(keys, { now: () => now });
    await v.verify(token({ tenant_id: tenantId }));
    await v.verify(token({ tenant_id: tenantId }));
    expect(fetches()).toBe(1);

    await rejected(v.verify(token({ tenant_id: tenantId }, k2)), /unknown signing key/);
    expect(fetches()).toBe(1); // within the interval: no refresh, no per-request call to Keycloak

    keys.push(k2.jwk); // Keycloak rotated
    now += 60_000;
    expect(await v.verify(token({ tenant_id: tenantId, exp: now / 1000 + 300 }, k2))).toMatchObject({ kind: 'tenant' });
    expect(fetches()).toBe(2);
  });

  it('a JWKS outage is not a 401: the fetch error propagates', async () => {
    const v = new TokenVerifier({ issuer: ISS, audience: AUD, now: () => NOW, jwks: async () => { throw new Error('down'); } });
    const err = await v.verify(token({ tenant_id: tenantId })).catch((e) => e);
    expect(err).not.toBeInstanceOf(TokenRejected);
  });
});
