import type { ErpContext } from '@erp/contracts';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Pool, PoolClient } from 'pg';
import type { TenantLocation } from './tenant-location';

// The tenant resolution layer (Server_Architecture §2.2, TenantConnectionProvider).
// All tenant data access goes through run(): it routes to the tenant's database from the
// tenant record (never from the envelope) and sets app.tenant_id with SET LOCAL, which is
// the only form that is safe under PgBouncer transaction pooling. runCentral() is the same
// door to the shared database, for the rows that live only there (tenant, subscription).
//
// It is also the admin data path: a platform user reaches tenant data only through
// ctx.platform.actingOnTenantId, and every such access is logged centrally before it happens.
// Never add a way around it (BYPASSRLS, a second pool as the table owner).

export class TenantContextError extends Error {}

// Set for as long as a tenant transaction holds its pool connection. Checking out a second
// connection from the same pool while holding one deadlocks it under load (MODULE_CONTRACT §0).
const openTenantTx = new AsyncLocalStorage<true>();

/** Throws when called inside an open tenant transaction: call it before any pool checkout. */
export function assertNoOpenTenantTx(): void {
  if (openTenantTx.getStore()) throw new Error('nested database checkout while a tenant transaction is open');
}

type Work<T> = (db: PoolClient) => Promise<T>;
const noDedicated = (): Pool => { throw new TenantContextError('dedicated databases are not configured'); };

export class TenantConnectionProvider {
  // Dedicated locations only: they never change once provisioned. A shared tenant's lookup rides in its own transaction.
  private readonly located = new Map<string, TenantLocation>();

  /** shared and poolFor's pools connect as erp_app, never as the schema owner. */
  constructor(private readonly shared: Pool, private readonly poolFor: (loc: TenantLocation) => Pool = noDedicated) {}

  /** snapshot: one consistent, read-only view for the whole of fn (exports, reports). */
  async run<T>(ctx: ErpContext, fn: Work<T>, opts: { snapshot?: boolean } = {}): Promise<T> {
    return this.transaction(ctx, tenantOf(ctx), 'route', fn, opts.snapshot);
  }

  /** The tenant's rows in the shared database (tenant record, subscription), whatever its isolation mode. */
  async runCentral<T>(ctx: ErpContext, fn: Work<T>): Promise<T> {
    return this.transaction(ctx, tenantOf(ctx), 'central', fn);
  }

  /**
   * The one transaction for a tenant that does not exist yet: a platform user creates it,
   * logged like any admin access. Refused when the tenant row already exists. fn inserts it.
   */
  async runForNewTenant<T>(ctx: ErpContext, tenantId: string, fn: Work<T>): Promise<T> {
    if (!ctx.platform) throw new TenantContextError('only platform users create tenants');
    return this.transaction(ctx, tenantId, 'create', fn);
  }

  private async transaction<T>(ctx: ErpContext, tenantId: string, kind: 'route' | 'central' | 'create', fn: Work<T>, snapshot = false) {
    assertNoOpenTenantTx();
    return openTenantTx.run(true, async () => {
      if (ctx.platform) {
        // Own autocommit checkout on the shared database: the record survives a failed request on any database.
        await this.shared.query(
          'INSERT INTO platform.admin_access_log (actor_id, roles, target_tenant_id, request_id) VALUES ($1, $2, $3, $4)',
          [ctx.subject.userId, ctx.platform.roles, tenantId, ctx.requestId],
        );
      }
      const cached = kind === 'route' ? this.located.get(tenantId) : undefined;
      if (cached) return this.checkedOut(this.poolFor(cached), tenantId, fn, snapshot);

      let dedicated: TenantLocation | undefined;
      const out = await this.checkedOut(this.shared, tenantId, async (db) => {
        if (kind === 'central') return fn(db);
        const { rows: [row] } = await db.query('SELECT isolation_mode, db_server, db_name FROM platform.tenant');
        if (kind === 'create') {
          // runForNewTenant skips routing, so it may only ever create.
          if (row) throw new TenantContextError(`tenant ${tenantId} already exists`);
          return fn(db);
        }
        if (!row) throw new TenantContextError(`tenant ${tenantId} is unknown`);
        if (row.isolation_mode === 'shared') return fn(db);
        dedicated = { mode: 'dedicated', server: row.db_server, dbName: row.db_name };
        return undefined as T;
      }, snapshot);
      if (!dedicated) return out;
      this.located.set(tenantId, dedicated);
      return this.checkedOut(this.poolFor(dedicated), tenantId, fn, snapshot);
    });
  }

  private async checkedOut<T>(pool: Pool, tenantId: string, fn: Work<T>, snapshot: boolean) {
    const db = await pool.connect();
    try {
      // The isolation level must be set at BEGIN: SET TRANSACTION after set_config is refused.
      await db.query(snapshot ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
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

// Fail closed: no tenant and no explicit admin target means no tenant data.
function tenantOf(ctx: ErpContext): string {
  const tenantId = ctx.tenant?.tenantId ?? ctx.platform?.actingOnTenantId;
  if (!tenantId) throw new TenantContextError('no tenant in context');
  return tenantId;
}
