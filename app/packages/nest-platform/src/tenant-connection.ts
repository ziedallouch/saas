import { randomUUID } from 'node:crypto';
import type { ErpContext } from '@erp/contracts';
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
   * logged like any admin access, with no "tenant exists" check. fn inserts the tenant row.
   */
  async runForNewTenant<T>(ctx: ErpContext, tenantId: string, fn: (db: PoolClient) => Promise<T>): Promise<T> {
    if (!ctx.platform) throw new TenantContextError('only platform users create tenants');
    return this.transaction(ctx, tenantId, false, fn);
  }

  /** The one write that has no tenant yet: a platform user creates it, logged like any admin access. */
  async createTenant(ctx: ErpContext, name: string): Promise<string> {
    if (!ctx.platform) throw new TenantContextError('only platform users create tenants');
    const id = randomUUID();
    await this.transaction(ctx, id, false, async (db) => {
      await db.query('INSERT INTO platform.tenant (id, name) VALUES ($1, $2)', [id, name]);
      // Every module's default roles (Documentation §10), entitled or not: the pack gates
      // features, not roles — the same reason soft-lock keeps roles.
      await db.query(
        `INSERT INTO platform.role (tenant_id, name, is_system)
         SELECT $1, name, true FROM platform.system_role ORDER BY module_id, position`, [id],
      );
      await db.query(
        `INSERT INTO platform.role_permission (tenant_id, role_id, permission)
         SELECT r.tenant_id, r.id, unnest(s.permissions)
         FROM platform.role r JOIN platform.system_role s ON s.name = r.name`,
      );
    });
    return id;
  }

  private async transaction<T>(ctx: ErpContext, tenantId: string, exists: boolean, fn: (db: PoolClient) => Promise<T>, snapshot = false) {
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
