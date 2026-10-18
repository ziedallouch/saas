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
