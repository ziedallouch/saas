import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Entitlement, UserPermissions } from '@erp/contracts';
import { verifyContext } from '@erp/nest-platform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EntitlementUnavailable } from './entitlement';
import { createGateway } from './server';
import { TokenVerifier } from './token';

const ISS = 'http://localhost:58080/realms/erp';
const SECRET = 'test-secret';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(claims: Record<string, unknown>) {
  const body = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({
    iss: ISS, aud: 'erp-gateway', exp: Date.now() / 1000 + 300, typ: 'Bearer', sub: randomUUID(), preferred_username: 'amel', ...claims,
  })}`;
  return `Bearer ${body}.${sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')}`;
}

const acme = randomUUID();
const globex = randomUUID();
const unknown = randomUUID();
const broken = randomUUID();
const entitlement: Entitlement = { features: ['hr.employee'], status: 'active', isolationMode: 'shared', packVersion: randomUUID() };
const permissions: UserPermissions = { permissions: ['hr.employee.read'], scopes: { 'hr.employee.read': 'tenant' } };

// Stub platform-core: records what reached it.
const seen: { method?: string; url?: string; headers: IncomingHttpHeaders; body: string }[] = [];
let upstream: Server;
let gateway: Server;
let base = '';
beforeAll(async () => {
  upstream = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    res.writeHead(201, { 'content-type': 'application/json' }).end('{"ok":true}');
  }).listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  gateway = createGateway({
    verifier: new TokenVerifier({ issuer: ISS, audience: 'erp-gateway', jwks: async () => ({ keys: [jwk] }) }),
    resolver: {
      resolveRequest: async ({ tenantId }) => {
        if (tenantId === broken) throw new EntitlementUnavailable('down');
        return tenantId === unknown ? null : { entitlement, permissions };
      },
    },
    upstream: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
    secret: SECRET,
    allowedOrigins: ['http://localhost:4200', 'http://localhost:4201'],
  }).listen(0, '127.0.0.1');
  await once(gateway, 'listening');
  base = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
});
afterAll(() => { gateway?.close(); upstream?.close(); });

const call = (path: string, headers: Record<string, string> = {}, init: RequestInit = {}) =>
  fetch(`${base}${path}`, { ...init, headers });
const last = () => seen[seen.length - 1];

describe('HTTP gateway', () => {
  it('no token or a bad token → 401 and nothing reaches platform-core', async () => {
    const before = seen.length;
    for (const auth of [undefined, 'Bearer a.b.c', token({ tenant_id: acme, iss: 'https://evil' })]) {
      const res = await call('/subscription', auth ? { authorization: auth } : {});
      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe('UNAUTHENTICATED');
    }
    expect(seen.length).toBe(before);
  });

  it('a tenant token reaches upstream with an envelope for its own tenant; a forged client envelope is dropped', async () => {
    const forged = {
      'x-erp-ctx-version': '1', 'x-erp-ctx': b64({ tenant: { tenantId: globex } }), 'x-erp-ctx-sig': 'forged',
    };
    const res = await call('/admin/x?a=1', {
      authorization: token({ tenant_id: acme, realm_access: { roles: ['tenant-admin'] } }), 'content-type': 'application/json', ...forged,
    }, { method: 'POST', body: '{"n":1}' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    const got = last();
    expect([got.method, got.url, got.body]).toEqual(['POST', '/admin/x?a=1', '{"n":1}']);
    expect(got.headers['x-erp-ctx-sig']).not.toBe('forged');
    expect(got.headers.authorization).toBeUndefined();
    const ctx = verifyContext(got.headers, [SECRET]);
    expect(ctx?.tenant).toMatchObject({ tenantId: acme, admin: true, permissions: ['hr.employee.read'] });
    expect(ctx?.platform).toBeUndefined();
    expect(ctx?.clientIp).toBe('127.0.0.1'); // the socket peer, not a client header
  });

  it('the acting-on header is ignored for a tenant token: no envelope for another tenant', async () => {
    const res = await call('/subscription', { authorization: token({ tenant_id: acme }), 'x-erp-acting-on': globex });
    expect(res.status).toBe(201);
    const ctx = verifyContext(last().headers, [SECRET]);
    expect(ctx?.tenant?.tenantId).toBe(acme);
    expect(ctx?.platform).toBeUndefined();
    expect(JSON.stringify(ctx)).not.toContain(globex);
  });

  it('a platform token gets a platform envelope; acting-on is honoured only as a uuid', async () => {
    const auth = token({ realm_access: { roles: ['super-admin'] } });
    expect((await call('/catalog', { authorization: auth })).status).toBe(201);
    expect(verifyContext(last().headers, [SECRET])).toMatchObject({ platform: { roles: ['super-admin'] } });
    await call('/admin/tenants/x', { authorization: auth, 'x-erp-acting-on': globex });
    expect(verifyContext(last().headers, [SECRET])?.platform?.actingOnTenantId).toBe(globex);
    expect((await call('/catalog', { authorization: auth, 'x-erp-acting-on': 'acme' })).status).toBe(400);
  });

  it('unknown tenant → 403 (fail closed); entitlement unavailable → 503; neither reaches upstream', async () => {
    const before = seen.length;
    const res = await call('/subscription', { authorization: token({ tenant_id: unknown }) });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('CONTEXT_INVALID');
    expect((await call('/subscription', { authorization: token({ tenant_id: broken }) })).status).toBe(503);
    expect(seen.length).toBe(before);
  });

  it('CORS preflight is allowed for :4200 and refused for another origin', async () => {
    const pre = (origin: string) => call('/catalog', {
      origin, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization',
    }, { method: 'OPTIONS' });
    const ok = await pre('http://localhost:4200');
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:4200');
    expect(ok.headers.get('access-control-allow-headers')).toMatch(/Authorization/);
    const no = await pre('http://evil.test');
    expect(no.status).toBe(403);
    expect(no.headers.get('access-control-allow-origin')).toBeNull();
  });
});
