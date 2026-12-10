import type { RoleAssignment, Scope, SystemRoleDef, TxHandle } from '@erp/contracts';
import { and, asc, eq, inArray, notExists, sql } from 'drizzle-orm';
import { type Db, dbOf } from '../../../shared/infrastructure/db';
import type { RoleRepository } from '../application/role.repository';
import type { Role } from '../domain/role';
import { role, rolePermission, securityEvent, tenantUser, userRole } from './schema';

// Every call runs on the caller's tenant transaction (TenantTx), so RLS decides what exists:
// another tenant's role id is simply not found. New rows take tenant_id from the SET LOCAL.

const currentTenant = sql`current_setting('app.tenant_id')::uuid`;

/** null on a unique violation: the role name is taken in this tenant. */
const unlessDuplicate = <T>(q: Promise<T>): Promise<T | null> =>
  q.catch((e: { code?: string }) => { if (e.code === '23505') return null; throw e; });

export class DrizzleRoleRepository implements RoleRepository {
  async list(tx: TxHandle): Promise<Role[]> {
    const db = dbOf(tx);
    return withPermissions(db, await db.select({ id: role.id, name: role.name, isSystem: role.isSystem }).from(role).orderBy(asc(role.name)));
  }

  async get(tx: TxHandle, id: string): Promise<Role> {
    const db = dbOf(tx);
    const [r] = await withPermissions(db, await db.select({ id: role.id, name: role.name, isSystem: role.isSystem }).from(role).where(eq(role.id, id)));
    return r;
  }

  async insert(tx: TxHandle, name: string): Promise<string | null> {
    const rows = await unlessDuplicate(dbOf(tx).insert(role).values({ tenantId: currentTenant, name }).returning({ id: role.id }));
    return rows?.[0].id ?? null;
  }

  async rename(tx: TxHandle, id: string, name: string): Promise<boolean> {
    return (await unlessDuplicate(dbOf(tx).update(role).set({ name }).where(eq(role.id, id)))) !== null;
  }

  async lock(tx: TxHandle, id: string): Promise<{ isSystem: boolean } | undefined> {
    const [r] = await dbOf(tx).select({ isSystem: role.isSystem }).from(role).where(eq(role.id, id)).for('update');
    return r;
  }

  async members(tx: TxHandle, id: string): Promise<string[]> {
    const rows = await dbOf(tx).selectDistinct({ userId: userRole.userId }).from(userRole).where(eq(userRole.roleId, id));
    return rows.map((m) => m.userId);
  }

  async addPermissions(tx: TxHandle, id: string, permissions: string[]): Promise<void> {
    if (!permissions.length) return;
    await dbOf(tx).insert(rolePermission).values(permissions.map((permission) => ({ tenantId: currentTenant, roleId: id, permission })));
  }

  async clearPermissions(tx: TxHandle, id: string): Promise<void> {
    await dbOf(tx).delete(rolePermission).where(eq(rolePermission.roleId, id));
  }

  async remove(tx: TxHandle, id: string): Promise<void> {
    await dbOf(tx).delete(role).where(eq(role.id, id));
  }

  grants(tx: TxHandle, userId: string): Promise<{ permission: string; scope: Scope }[]> {
    return dbOf(tx).select({ permission: rolePermission.permission, scope: userRole.scope }).from(userRole)
      .innerJoin(rolePermission, and(eq(rolePermission.tenantId, userRole.tenantId), eq(rolePermission.roleId, userRole.roleId)))
      // A disabled user loses access at once, whatever roles they still hold.
      .where(and(eq(userRole.userId, userId), notExists(dbOf(tx).select({ one: sql`1` }).from(tenantUser)
        .where(and(eq(tenantUser.id, userId), eq(tenantUser.status, 'disabled'))))))
      .orderBy(asc(rolePermission.permission));
  }

  async setUserRoles(tx: TxHandle, userId: string, roles: { roleId: string; scope: Scope }[]): Promise<void> {
    const db = dbOf(tx);
    await db.delete(userRole).where(eq(userRole.userId, userId));
    if (roles.length) await db.insert(userRole).values(roles.map((r) => ({ tenantId: currentTenant, userId, ...r })));
  }

  async userExists(tx: TxHandle, userId: string): Promise<boolean> {
    return (await dbOf(tx).select({ id: tenantUser.id }).from(tenantUser).where(eq(tenantUser.id, userId))).length > 0;
  }

  assignments(tx: TxHandle, userId?: string): Promise<RoleAssignment[]> {
    return dbOf(tx).select({ userId: userRole.userId, roleId: userRole.roleId, roleName: role.name, scope: userRole.scope }).from(userRole)
      .innerJoin(role, and(eq(role.tenantId, userRole.tenantId), eq(role.id, userRole.roleId)))
      .where(userId ? eq(userRole.userId, userId) : undefined)
      .orderBy(asc(role.name));
  }

  async holders(tx: TxHandle, permission: string): Promise<{ userId: string; scope: Scope }[]> {
    const rank = { self: 1, department: 2, tenant: 3 } as const;
    const widest = new Map<string, Scope>();
    for (const g of await dbOf(tx).select({ userId: userRole.userId, scope: userRole.scope }).from(userRole)
      .innerJoin(rolePermission, and(eq(rolePermission.tenantId, userRole.tenantId), eq(rolePermission.roleId, userRole.roleId)))
      .where(and(eq(rolePermission.permission, permission), notExists(dbOf(tx).select({ one: sql`1` }).from(tenantUser)
        .where(and(eq(tenantUser.id, userRole.userId), eq(tenantUser.status, 'disabled'))))))) {
      if (rank[g.scope] > rank[widest.get(g.userId) ?? 'self'] || !widest.has(g.userId)) widest.set(g.userId, g.scope);
    }
    return [...widest].map(([userId, scope]) => ({ userId, scope }));
  }

  async disabled(tx: TxHandle, userIds: string[]): Promise<string[]> {
    if (!userIds.length) return [];
    const rows = await dbOf(tx).select({ id: tenantUser.id }).from(tenantUser)
      .where(and(inArray(tenantUser.id, userIds), eq(tenantUser.status, 'disabled')));
    return rows.map((r) => r.id);
  }

  async recordDenial(tx: TxHandle, actorId: string, requestId: string, permission: string): Promise<void> {
    // No RETURNING: erp_app may only append here.
    await dbOf(tx).insert(securityEvent).values({ tenantId: currentTenant, kind: 'permission_denied', actorId, requestId, detail: { permission } });
  }

  async seedSystemRoles(tx: TxHandle, tenantId: string, roles: SystemRoleDef[]): Promise<void> {
    if (!roles.length) return;
    const db = dbOf(tx);
    // Additive, so the deploy step can rerun it on existing tenants. A custom role that already took
    // a template's name keeps it and gets nothing.
    await db.insert(role).values(roles.map((r) => ({ tenantId, name: r.name, isSystem: true }))).onConflictDoNothing();
    const system = await db.select({ id: role.id, name: role.name }).from(role)
      .where(and(eq(role.isSystem, true), inArray(role.name, roles.map((r) => r.name))));
    const ids = new Map(system.map((r) => [r.name, r.id]));
    const grants = roles.filter((r) => ids.has(r.name))
      .flatMap((r) => r.permissions.map((permission) => ({ tenantId, roleId: ids.get(r.name)!, permission })));
    if (grants.length) await db.insert(rolePermission).values(grants).onConflictDoNothing();
  }
}

/** Each role with its permissions ordered by code. */
async function withPermissions(db: Db, roles: Omit<Role, 'permissions'>[]): Promise<Role[]> {
  if (!roles.length) return [];
  const perms = await db.select({ roleId: rolePermission.roleId, permission: rolePermission.permission }).from(rolePermission)
    .where(inArray(rolePermission.roleId, roles.map((r) => r.id))).orderBy(asc(rolePermission.permission));
  return roles.map((r) => ({ ...r, permissions: perms.filter((p) => p.roleId === r.id).map((p) => p.permission) }));
}
