// Local development only: calls platform-core with a signed context envelope, standing in
// for the gateway (which does not exist yet). Without the envelope every route answers 403.
//
//   npm run call -- GET /catalog                                  (as a super-admin)
//   npm run call -- POST /admin/tenants '{"name":"Acme"}'
//   npm run call -- GET /admin/tenants/<id> --on <id>              (staff acting on a tenant)
//   npm run call -- GET /subscription --tenant <id>                (as a user of that tenant)
//   npm run call -- PUT /admin/pack-versions/<id>/price '{"price":"49.90","currency":"EUR"}' --as pricing-admin
import { randomUUID } from 'node:crypto';
import type { ErpContext, PlatformRole } from '@erp/contracts';
import { signContext } from '@erp/nest-platform';

const args = process.argv.slice(2).filter((a) => a !== '--');
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : args.splice(i, 2)[1];
};
const tenantId = flag('tenant');
const roles = (flag('as') ?? 'super-admin').split(',') as PlatformRole[];
const on = flag('on');
const [method, path, body] = args;
if (!method || !path) {
  console.error('usage: npm run call -- <METHOD> <path> [json-body] [--tenant <id> | --as <role,...> --on <tenantId>]');
  process.exit(1);
}

const now = Date.now();
const ctx: ErpContext = {
  v: 1, requestId: randomUUID(), issuedAt: now, expiresAt: now + 30_000,
  subject: { userId: 'dev-user', username: 'dev' },
  ...(tenantId
    ? { tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {} } }
    : { platform: { roles, actingOnTenantId: on } }),
};
const secret = (process.env.ERP_CTX_SECRETS ?? 'local-dev-only-context-secret-not-for-any-real-env').split(',')[0];

const res = await fetch(`http://localhost:${process.env.PORT ?? 3000}${path}`, {
  method,
  headers: { 'content-type': 'application/json', ...signContext(ctx, secret) },
  body,
});
console.log(res.status, JSON.stringify(await res.json(), null, 2));
