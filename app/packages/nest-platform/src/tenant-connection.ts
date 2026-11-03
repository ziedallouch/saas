import type { ErpContext } from '@erp/contracts';
import type { Pool, PoolClient } from 'pg';

// The tenant resolution layer (Server_Architecture §2.2, TenantConnectionProvider).
// All tenant data access goes through run(): it picks the database from the tenant's
// isolation_mode and sets app.tenant_id with SET LOCAL, which is the only form that is
// safe under PgBouncer transaction pooling.
//
// shortcut: plain class, not yet a Nest @Injectable — wire it into a module when the
// first Nest service (with ErpContextMiddleware) exists.

export class TenantContextError extends Error {}

export class TenantConnectionProvider {
  /** shared: a pool that connects as erp_app, never as the schema owner. */
  constructor(private readonly shared: Pool) {}

  async run<T>(ctx: ErpContext, fn: (db: PoolClient) => Promise<T>): Promise<T> {
    // Fail closed. Platform users carry no tenant; their path is the audited admin path.
    if (!ctx.tenant) throw new TenantContextError('no tenant in context');
    if (ctx.tenant.isolationMode === 'dedicated') {
      throw new TenantContextError('dedicated isolation is not implemented');
    }

    const db = await this.shared.connect();
    try {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.tenant.tenantId]);
      const out = await fn(db);
      await db.query('COMMIT');
      db.release();
      return out;
    } catch (e) {
      // A connection whose ROLLBACK failed is in an unknown state: destroy, never reuse.
      await db.query('ROLLBACK').then(() => db.release(), (err) => db.release(err));
      throw e;
    }
  }
}
