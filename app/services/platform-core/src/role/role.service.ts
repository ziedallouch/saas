import { Inject, Injectable } from '@nestjs/common';
import type { ErpContext } from '@erp/contracts';
import { TenantConnectionProvider } from '@erp/nest-platform';
import type { PoolClient } from 'pg';
import { EntitlementCache } from '../shared/entitlement-cache';
import { apiError } from '../shared/errors';

// Tenant custom roles (Documentation §10): a tenant-admin composes roles from permissions.
// Roles live in the database, never in Keycloak. All access under RLS, so a role id from
// another tenant is simply not found.
//
// shortcut: assigning roles to users comes with user management.

export interface Role { id: string; name: string; isSystem: boolean; permissions: string[] }

const SELECT = `
  SELECT r.id, r.name, r.is_system AS "isSystem",
         ARRAY(SELECT rp.permission FROM platform.role_permission rp WHERE rp.role_id = r.id ORDER BY rp.permission) AS permissions
  FROM platform.role r`;

/** tenant-admin administers the account; it grants no module permission (§10). */
function requireTenantAdmin(ctx: ErpContext) {
  if (!ctx.tenant?.admin) throw apiError(403, 'PERMISSION_DENIED', 'requires tenant-admin');
}

const duplicate = (e: { code?: string }) => {
  throw e.code === '23505' ? apiError(409, 'CONFLICT', 'a role with this name already exists') : e;
};

@Injectable()
export class RoleService {
  constructor(
    @Inject(TenantConnectionProvider) private readonly db: TenantConnectionProvider,
    @Inject(EntitlementCache) private readonly cache: EntitlementCache,
  ) {}

  list(ctx: ErpContext): Promise<Role[]> {
    requireTenantAdmin(ctx);
    return this.db.run(ctx, async (c) => (await c.query(`${SELECT} ORDER BY r.name`)).rows);
  }

  create(ctx: ErpContext, name: string, permissions: string[]): Promise<Role> {
    requireTenantAdmin(ctx);
    return this.db.run(ctx, async (c) => {
      const id = await c.query(
        "INSERT INTO platform.role (tenant_id, name) VALUES (current_setting('app.tenant_id')::uuid, $1) RETURNING id", [name],
      ).then((r) => r.rows[0].id as string, duplicate);
      await setPermissions(c, id, permissions);
      return (await c.query(`${SELECT} WHERE r.id = $1`, [id])).rows[0];
    });
  }

  /** Replaces name and permissions. Members' cached permissions are busted after commit. */
  async update(ctx: ErpContext, id: string, name: string, permissions: string[]): Promise<Role> {
    requireTenantAdmin(ctx);
    const { role, members } = await this.db.run(ctx, async (c) => {
      const members = await lockCustom(c, id);
      await c.query('UPDATE platform.role SET name = $2 WHERE id = $1', [id, name]).catch(duplicate);
      await c.query('DELETE FROM platform.role_permission WHERE role_id = $1', [id]);
      await setPermissions(c, id, permissions);
      return { role: (await c.query(`${SELECT} WHERE r.id = $1`, [id])).rows[0] as Role, members };
    });
    await this.cache.bustPermissions(ctx, members);
    return role;
  }

  /** Its permissions and assignments go with it (ON DELETE CASCADE in 0002). */
  async remove(ctx: ErpContext, id: string): Promise<void> {
    requireTenantAdmin(ctx);
    const members = await this.db.run(ctx, async (c) => {
      const members = await lockCustom(c, id);
      await c.query('DELETE FROM platform.role WHERE id = $1', [id]);
      return members;
    });
    await this.cache.bustPermissions(ctx, members);
  }
}

/** Locks a custom role for this transaction and returns the users holding it. */
async function lockCustom(c: PoolClient, id: string): Promise<string[]> {
  const { rows: [r] } = await c.query('SELECT is_system FROM platform.role WHERE id = $1 FOR UPDATE', [id]);
  if (!r) throw apiError(404, 'NOT_FOUND', 'role not found');
  // System roles are the module defaults every tenant starts with; copy one to customize it.
  if (r.is_system) throw apiError(409, 'CONFLICT', 'system roles cannot be changed');
  return (await c.query('SELECT DISTINCT user_id FROM platform.user_role WHERE role_id = $1', [id])).rows.map((m) => m.user_id);
}

async function setPermissions(c: PoolClient, roleId: string, permissions: string[]) {
  const wanted = [...new Set(permissions)];
  // From the declared list only (§10). A permission deprecated later stays in existing
  // roles — tenant configuration is never stripped — but cannot be newly granted.
  const known = (await c.query("SELECT code FROM platform.permission WHERE code = ANY($1) AND status = 'active'", [wanted])).rows.map((r) => r.code);
  const unknown = wanted.filter((p) => !known.includes(p));
  if (unknown.length) throw apiError(400, 'INVALID_REQUEST', `unknown or deprecated permissions: ${unknown.join(', ')}`);
  return c.query(
    `INSERT INTO platform.role_permission (tenant_id, role_id, permission)
     SELECT current_setting('app.tenant_id')::uuid, $1, p FROM unnest($2::text[]) AS p`,
    [roleId, wanted],
  );
}
