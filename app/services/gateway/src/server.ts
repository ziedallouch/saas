import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { ApiError, ErpContext, ErrorCode } from '@erp/contracts';
import { signContext } from '@erp/nest-platform';
import { z } from 'zod';
import { EntitlementUnavailable, type EntitlementResolver, mintTenantContext } from './entitlement';
import { type Identity, TokenRejected } from './token';

// The HTTP gateway (Server_Architecture §4.1): bearer token → identity → entitlement and
// permissions → signed envelope → platform-core. Nothing reaches upstream without an
// envelope the gateway minted itself; client headers are not forwarded except the few
// listed below, so a browser cannot smuggle its own x-erp-ctx.

/** Staff acting on one tenant. Honoured only for platform identities, never for tenant users. */
export const ACTING_ON_HEADER = 'x-erp-acting-on';
const FORWARDED = ['content-type', 'accept'];
const MAX_BODY = 1_000_000;

export interface GatewayOptions {
  verifier: { verify(authorization: string | undefined): Promise<Identity> };
  resolver: Pick<EntitlementResolver, 'resolveRequest'>;
  upstream: string;
  /** Signing secret: the first of ERP_CTX_SECRETS. */
  secret: string;
  allowedOrigins: string[];
}

class Fail extends Error {
  constructor(readonly status: number, readonly code: ErrorCode, message: string) { super(message); }
}

export function createGateway(o: GatewayOptions) {
  const upstream = o.upstream.replace(/\/+$/, '');

  async function envelope(req: IncomingMessage, requestId: ReturnType<typeof randomUUID>): Promise<ErpContext> {
    const id = await o.verifier.verify(req.headers.authorization).catch((e) => {
      if (!(e instanceof TokenRejected)) throw new Fail(503, 'UNAVAILABLE', 'identity provider keys unavailable');
      if (e.security) console.warn(`[security] ${requestId} token rejected: ${e.message}`);
      throw new Fail(401, 'UNAUTHENTICATED', e.message);
    });
    const subject = { userId: id.userId, username: id.username };
    // shortcut: the socket's peer; behind ingress-nginx that is the ingress pod, so read its X-Forwarded-For hop once the gateway is deployed.
    const clientIp = req.socket.remoteAddress?.replace(/^::ffff:(?=\d+\.)/, '');

    if (id.kind === 'platform') {
      const raw = req.headers[ACTING_ON_HEADER];
      const on = raw === undefined ? undefined : z.string().uuid().safeParse(raw);
      if (on && !on.success) throw new Fail(400, 'INVALID_REQUEST', `${ACTING_ON_HEADER} must be one uuid`);
      const now = Date.now();
      return {
        v: 1, requestId, issuedAt: now, expiresAt: now + 30_000, subject, clientIp,
        platform: { roles: id.roles, actingOnTenantId: on?.data },
      };
    }

    // Tenant user: the tenant is the token's, whatever the request headers say.
    const r = await o.resolver.resolveRequest({ tenantId: id.tenantId, userId: id.userId, requestId }).catch((e) => {
      if (e instanceof EntitlementUnavailable) throw new Fail(503, 'UNAVAILABLE', 'entitlement unavailable');
      throw e;
    });
    if (!r) throw new Fail(403, 'CONTEXT_INVALID', 'unknown tenant');
    return { ...mintTenantContext(subject, id.tenantId, r.entitlement, r.permissions, id.admin, requestId), clientIp };
  }

  async function body(req: IncomingMessage) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) throw new Fail(413, 'INVALID_REQUEST', 'request body too large');
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  }

  function cors(req: IncomingMessage, res: ServerResponse) {
    const origin = req.headers.origin;
    res.setHeader('vary', 'Origin');
    if (!origin || !o.allowedOrigins.includes(origin)) return false;
    res.setHeader('access-control-allow-origin', origin);
    return true;
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const requestId = randomUUID();
    const allowed = cors(req, res);
    if (req.method === 'OPTIONS' && req.headers['access-control-request-method']) {
      if (!allowed) return send(res, 403, { error: { code: 'CONTEXT_INVALID', message: 'origin not allowed' } });
      res.writeHead(204, {
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
        'access-control-allow-headers': `Authorization, Content-Type, ${ACTING_ON_HEADER}`,
        'access-control-max-age': '600',
      });
      return res.end();
    }
    try {
      // Origin-form only: an absolute request target must not pick the upstream host.
      if (!req.url?.startsWith('/')) throw new Fail(400, 'INVALID_REQUEST', 'bad request target');
      const payload = await body(req);
      const ctx = await envelope(req, requestId); // after the body: the envelope's 30s starts now
      const headers: Record<string, string> = { ...signContext(ctx, o.secret), 'x-request-id': requestId };
      for (const h of FORWARDED) if (typeof req.headers[h] === 'string') headers[h] = req.headers[h] as string;
      const up = await fetch(`${upstream}${req.url}`, {
        method: req.method, headers,
        body: payload.length && req.method !== 'GET' && req.method !== 'HEAD' ? payload : undefined,
        signal: AbortSignal.timeout(30_000),
      }).catch(() => { throw new Fail(502, 'UNAVAILABLE', 'platform-core unavailable'); });
      const out = Buffer.from(await up.arrayBuffer());
      const type = up.headers.get('content-type');
      res.writeHead(up.status, type ? { 'content-type': type } : {});
      res.end(out);
    } catch (e) {
      if (!(e instanceof Fail)) console.error(`${requestId} gateway error`, e);
      const f = e instanceof Fail ? e : new Fail(500, 'UNAVAILABLE', 'gateway error');
      if (f.status === 401) res.setHeader('www-authenticate', 'Bearer');
      send(res, f.status, { error: { code: f.code, message: f.message, requestId } });
    }
  }

  return createServer((req, res) => { void handle(req, res); });
}

function send(res: ServerResponse, status: number, body: ApiError) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}
