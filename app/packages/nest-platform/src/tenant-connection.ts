import type { ErpContext } from '@erp/contracts';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Pool, PoolClient } from 'pg';

// The tenant resolution layer (Server_Architecture §2.2, TenantConnectionProvider).
// All tenant data access goes through run(): it picks the database from the tenant's
// isolation_mode and sets app.tenant_id with SET LOCAL, which is the only form that is
// safe under PgBouncer transaction pooling.
//
// It is also the admin data path: a platform user reaches tenant data only through
// ctx.platform.actingOnTenantId, and every such access is logged before it happens.
// Never add a way around it (BYPASSRLS, a second pool as the table owner).
//
// shortcut: plain class, not yet a Nest @Injectable — wire it into a module when the
// first Nest service (with ErpContextMiddleware) exists.

export class TenantContextError extends Error {}

// Set for as long as a tenant transaction holds its pool connection. Checking out a second
// connection from the same pool while holding one deadlocks it under load (MODULE_CONTRACT §0).
const openTenantTx = new AsyncLocalStorage<true>();

/** Throws when called inside an open tenant transaction: call it before any pool checkout. */
export function assertNoOpenTenantTx(): void {
  if (openTenantTx.getStore()) throw new Error('nested database checkout while a tenant transaction is open');
}

export class TenantConnectionProvider {
  /** shared: a pool that connects as erp_app, never as the schema owner. */
  constructor(private readonly shared: Pool) {}

  /** snapshot: one consistent, read-only view for the whole of fn (exports, reports). */
  async run<T>(ctx: ErpContext, fn: (db: PoolClient) => Promise<T>, opts: { snapshot?: boolean } = {}): Promise<T> {
    // Fail closed: no tenant and no explicit admin target means no tenant data.
    const tenantId = ctx.tenant?.tenantId ?? ctx.platform?.actingOnTenantId;
    if (!tenantId) throw new TenantContextError('no tenant in context');
    if (ctx.tenant?.isolationMode === 'dedicated') {
      throw new TenantContextError('dedicated isolation is not implemented');
    }
    return this.transaction(ctx, tenantId, true, fn, opts.snapshot);
  }

  /**
   * The one transaction for a tenant that does not exist yet: a platform user creates it,
   * logged like any admin access. Refused when the tenant row already exists. fn inserts it.
   */
  async runForNewTenant<T>(ctx: ErpContext, tenantId: string, fn: (db: PoolClient) => Promise<T>): Promise<T> {
    if (!ctx.platform) throw new TenantContextError('only platform users create tenants');
    return this.transaction(ctx, tenantId, false, fn);
  }

  private async transaction<T>(ctx: ErpContext, tenantId: string, exists: boolean, fn: (db: PoolClient) => Promise<T>, snapshot = false) {
    assertNoOpenTenantTx();
    return openTenantTx.run(true, () => this.checkedOut(ctx, tenantId, exists, fn, snapshot));
  }

  private async checkedOut<T>(ctx: ErpContext, tenantId: string, exists: boolean, fn: (db: PoolClient) => Promise<T>, snapshot: boolean) {
    const db = await this.shared.connect();
    try {
      if (ctx.platform) {
        // Autocommit, outside the work's transaction: the record survives a failed request.
        await db.query(
          'INSERT INTO platform.admin_access_log (actor_id, roles, target_tenant_id, request_id) VALUES ($1, $2, $3, $4)',
          [ctx.subject.userId, ctx.platform.roles, tenantId, ctx.requestId],
        );
      }
      // The isolation level must be set at BEGIN: SET TRANSACTION after set_config is refused.
      await db.query(snapshot ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      if (ctx.platform && exists) {
        // The envelope carries no isolation_mode for an admin target; read it under RLS.
        const { rows } = await db.query('SELECT isolation_mode FROM platform.tenant');
        if (rows[0]?.isolation_mode !== 'shared') {
          throw new TenantContextError(`tenant ${tenantId} is unknown or not shared`);
        }
      } else if (!exists && (await db.query('SELECT 1 FROM platform.tenant')).rowCount) {
        // runForNewTenant skips the isolation_mode check above, so it may only ever create.
        throw new TenantContextError(`tenant ${tenantId} already exists`);
      }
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
