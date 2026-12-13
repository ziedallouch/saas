// Local development only: starts platform-core against the dev Postgres (dev/docker-compose.yml).
// The defaults below are for 127.0.0.1 with trust auth; a real deployment sets these
// variables and runs src/main.ts, never this file.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.env.ERP_DATABASE_URL ??= 'postgres://erp_app@127.0.0.1:55432/erp';
process.env.ERP_REDIS_URL ??= 'redis://127.0.0.1:56379';
process.env.ERP_CTX_SECRETS ??= 'local-dev-only-context-secret-not-for-any-real-env';

// Tenant provisioning talks to the local Keycloak; its client secret lives in dev/.env (gitignored).
const envFile = new URL('../dev/.env', import.meta.url);
const kcSecret = existsSync(envFile) && readFileSync(envFile, 'utf8').match(/^KC_PLATFORM_CORE_SECRET=(.+)$/m)?.[1].trim();
if (kcSecret) {
  process.env.ERP_KEYCLOAK_URL ??= 'http://127.0.0.1:58080';
  process.env.ERP_KEYCLOAK_SECRET ??= kcSecret;
}

// Dedicated tenants: build their database as soon as they are created. A separate process as erp_migrator (direct
// connection), never the app's erp_app; on a cluster this is a job of its own. ERP_PROVISION_WATCH=0 turns it off.
if (process.env.ERP_PROVISION_WATCH !== '0') {
  const vite = fileURLToPath(new URL('../node_modules/vite-node/vite-node.mjs', import.meta.url));
  const script = fileURLToPath(new URL('./provision-tenant-dbs.ts', import.meta.url));
  const watcher = spawn(process.execPath, [vite, script, '--watch'], {
    stdio: 'inherit', env: { ...process.env, DATABASE_URL: process.env.ERP_MIGRATOR_URL ?? 'postgres://erp_migrator@127.0.0.1:55432/erp' },
  });
  process.on('exit', () => watcher.kill());
}

await import('../services/platform-core/src/main');
console.log(`platform-core on http://localhost:${process.env.PORT ?? 3000} — call it with: npm run call -- GET /catalog`);
