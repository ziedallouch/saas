import { coreClient, createRedis, EntitlementResolver } from './entitlement';
import { createGateway } from './server';
import { jwksFromUrl, TokenVerifier } from './token';

// Entry point. Every variable is required except ERP_GATEWAY_PORT (8081: 8080 is taken on the
// dev box), ERP_OIDC_AUDIENCE and ERP_CORS_ORIGINS; a missing one stops the process.
const env = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required`);
  return v;
};

const upstream = env('ERP_PLATFORM_CORE_URL');
const secret = env('ERP_CTX_SECRETS').split(',')[0];
const redis = createRedis(env('ERP_REDIS_URL'));
redis.on('error', () => {}); // Redis down reads as a cache miss; the resolver falls back to platform-core

const port = Number(process.env.ERP_GATEWAY_PORT ?? 8081);
createGateway({
  verifier: new TokenVerifier({
    issuer: env('ERP_OIDC_ISSUER'), audience: process.env.ERP_OIDC_AUDIENCE ?? 'erp-gateway', jwks: jwksFromUrl(env('ERP_OIDC_JWKS_URL')),
  }),
  resolver: new EntitlementResolver(redis, coreClient(upstream, secret)),
  upstream, secret,
  allowedOrigins: (process.env.ERP_CORS_ORIGINS ?? '').split(',').filter(Boolean),
}).listen(port, () => console.log(`gateway on http://localhost:${port} → ${upstream}`));
