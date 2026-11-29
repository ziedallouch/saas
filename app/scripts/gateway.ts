// Local development only: the HTTP gateway in front of `npm run dev`, against the local
// Keycloak (`npm run auth:up`) and Redis. A real deployment sets these variables and runs
// services/gateway/src/main.ts, never this file.
export {};
process.env.ERP_PLATFORM_CORE_URL ??= 'http://127.0.0.1:3000';
process.env.ERP_REDIS_URL ??= 'redis://127.0.0.1:56379';
process.env.ERP_CTX_SECRETS ??= 'local-dev-only-context-secret-not-for-any-real-env';
process.env.ERP_OIDC_ISSUER ??= 'http://localhost:58080/realms/erp';
// 127.0.0.1, not localhost: Node 18 resolves localhost to ::1, where Keycloak does not listen.
process.env.ERP_OIDC_JWKS_URL ??= 'http://127.0.0.1:58080/realms/erp/protocol/openid-connect/certs';
process.env.ERP_CORS_ORIGINS ??= 'http://localhost:4200,http://localhost:4201';

await import('../services/gateway/src/main');
