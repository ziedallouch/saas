// Local development only: starts platform-core against the dev Postgres (dev/docker-compose.yml).
// The defaults below are for 127.0.0.1 with trust auth; a real deployment sets these
// variables and runs src/main.ts, never this file.
export {};
process.env.ERP_DATABASE_URL ??= 'postgres://erp_app@127.0.0.1:55432/erp';
process.env.ERP_REDIS_URL ??= 'redis://127.0.0.1:56379';
process.env.ERP_CTX_SECRETS ??= 'local-dev-only-context-secret-not-for-any-real-env';

await import('../services/platform-core/src/main');
console.log(`platform-core on http://localhost:${process.env.PORT ?? 3000} — call it with: npm run call -- GET /catalog`);
