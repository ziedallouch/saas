import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

// The cross-tenant harness (Server_Architecture §2.3). One implementation, imported by
// every service, so nobody writes a weaker one.

export const urls = {
  // Must be erp_app: a test running as the table owner passes against a broken database.
  app: process.env.ERP_TEST_APP_URL ?? 'postgres://erp_app@127.0.0.1:55432/erp',
  migrator: process.env.ERP_TEST_MIGRATOR_URL ?? 'postgres://erp_migrator@127.0.0.1:55432/erp',
};

export async function connect(url: string): Promise<Client> {
  const c = new Client({ connectionString: url });
  await c.connect();
  return c;
}

/** A new sign-in account of the tenant (a platform.tenant_user row, no Keycloak); returns its id. */
export async function insertLogin(tenantId: string, firstName = 'Log', lastName = 'In'): Promise<string> {
  const id = randomUUID();
  const c = await connect(urls.app);
  try {
    await asTenant(c, tenantId, () => c.query(
      'INSERT INTO platform.tenant_user (tenant_id, id, email, first_name, last_name) VALUES ($1, $2, $3, $4, $5)',
      [tenantId, id, `${id}@t.test`, firstName, lastName]));
  } finally { await c.end(); }
  return id;
}

/** Runs fn in a transaction with app.tenant_id SET LOCAL — the only way the app may set it. */
export async function asTenant<T>(c: Client, tenantId: string | null, fn: () => Promise<T>): Promise<T> {
  await c.query('BEGIN');
  try {
    if (tenantId) await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const out = await fn();
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  }
}

/** migrate and catalog:sync visit every dedicated database, so test files that create or drop one hold this lock (session advisory lock) for the whole file. */
export async function lockDedicatedDbs(): Promise<() => Promise<void>> {
  const c = await connect(urls.migrator);
  await c.query('SELECT pg_advisory_lock(727001)');
  return async () => { await c.end(); };
}

/** DROP ... WITH (FORCE) cannot terminate an erp_app backend that is still exiting after pool.end(), so retry briefly. */
export async function dropDatabase(c: Client, name: string): Promise<void> {
  for (let i = 0; ; i++) {
    try { return void (await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)); }
    catch (e) { if (i >= 30 || (e as { code?: string }).code !== '42501') throw e; await new Promise((r) => setTimeout(r, 100)); }
  }
}
