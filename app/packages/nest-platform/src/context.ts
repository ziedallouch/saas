import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import { CONTEXT_VERSION, ErpContextSchema, type ApiError, type ErpContext } from '@erp/contracts';

// ErpContextMiddleware (Server_Architecture §3.1, §4.2): verify the gateway's signed
// envelope, then bind it to AsyncLocalStorage for the rest of the request. Every failure
// is the same 403 — fail closed, and tell a forger nothing about which check it failed.
//
// shortcut: bad signatures are not yet security-logged (§5); add it with AuditLogger.

const store = new AsyncLocalStorage<ErpContext>();

const sign = (payload: string, secret: string) => createHmac('sha256', secret).update(payload).digest();

/** Headers for a signed envelope. Used by the gateway, the scheduler and tests. */
export function signContext(ctx: ErpContext, secret: string): Record<string, string> {
  const payload = Buffer.from(JSON.stringify(ctx)).toString('base64url');
  return {
    'x-erp-ctx-version': String(CONTEXT_VERSION),
    'x-erp-ctx': payload,
    'x-erp-ctx-sig': sign(payload, secret).toString('base64url'),
  };
}

/** secrets: current first, then the previous one during a rotation overlap. */
export function verifyContext(h: IncomingHttpHeaders, secrets: string[], now = Date.now()): ErpContext | null {
  const payload = h['x-erp-ctx'];
  const sig = h['x-erp-ctx-sig'];
  if (h['x-erp-ctx-version'] !== String(CONTEXT_VERSION) || typeof payload !== 'string' || typeof sig !== 'string') {
    return null;
  }
  const given = Buffer.from(sig, 'base64url');
  const signed = secrets.some((s) => {
    const want = sign(payload, s);
    return want.length === given.length && timingSafeEqual(want, given);
  });
  if (!signed) return null;
  try {
    const parsed = ErpContextSchema.safeParse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
    return parsed.success && parsed.data.expiresAt > now ? parsed.data : null;
  } catch {
    return null;
  }
}

export function erpContextMiddleware(secrets: string[]) {
  if (!secrets.length || secrets.some((s) => s.length < 32)) throw new Error('context secrets missing or shorter than 32 chars');
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const ctx = verifyContext(req.headers, secrets);
    if (!ctx) {
      const body: ApiError = { error: { code: 'CONTEXT_INVALID', message: 'missing or invalid context' } };
      res.writeHead(403, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      return;
    }
    store.run(ctx, next);
  };
}

/** The current request's context. Throws outside a request: there is no default. */
export function currentContext(): ErpContext {
  const ctx = store.getStore();
  if (!ctx) throw new Error('no ErpContext bound to this request');
  return ctx;
}
