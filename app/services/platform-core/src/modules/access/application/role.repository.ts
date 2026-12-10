import type { RoleAssignment, Scope, SystemRoleDef, TxHandle } from '@erp/contracts';
import type { Role } from '../domain/role';

/** The access tables (role, role_permission, user_role, security_event), always on an open tenant transaction. */
export interface RoleRepository {
  /** Ordered by name, each role's permissions ordered by code. */
  list(tx: TxHandle): Promise<Role[]>;
  get(tx: TxHandle, id: string): Promise<Role>;
  /** The new role's id, or null when the name is taken in this tenant. */
  insert(tx: TxHandle, name: string): Promise<string | null>;
  /** false when the name is taken in this tenant. */
  rename(tx: TxHandle, id: string, name: string): Promise<boolean>;
  /** Locks the role for this transaction; undefined when this tenant cannot see it. */
  lock(tx: TxHandle, id: string): Promise<{ isSystem: boolean } | undefined>;
  /** The users holding the role. */
  members(tx: TxHandle, id: string): Promise<string[]>;
  addPermissions(tx: TxHandle, id: string, permissions: string[]): Promise<void>;
  clearPermissions(tx: TxHandle, id: string): Promise<void>;
  /** Its permissions and assignments go with it (ON DELETE CASCADE). */
  remove(tx: TxHandle, id: string): Promise<void>;
  /** One row per (permission, scope) the user holds through a role, ordered by permission. None for a disabled user. */
  grants(tx: TxHandle, userId: string): Promise<{ permission: string; scope: Scope }[]>;
  /** Replaces the user's assignments. A role id this tenant cannot see throws Postgres 23503. */
  setUserRoles(tx: TxHandle, userId: string, roles: { roleId: string; scope: Scope }[]): Promise<void>;
  userExists(tx: TxHandle, userId: string): Promise<boolean>;
  /** Every assignment in the tenant (or only userId's), with its role name, ordered by role name. */
  assignments(tx: TxHandle, userId?: string): Promise<RoleAssignment[]>;
  /** Active users holding the permission through a role, one row each with the widest of their scopes. */
  holders(tx: TxHandle, permission: string): Promise<{ userId: string; scope: Scope }[]>;
  /** Those of userIds whose tenant_user row is disabled. */
  disabled(tx: TxHandle, userIds: string[]): Promise<string[]>;
  recordDenial(tx: TxHandle, actorId: string, requestId: string, permission: string): Promise<void>;
  /** Copies the templates into the tenant as system roles, with their permissions; adds only what is missing, so it can be rerun. */
  seedSystemRoles(tx: TxHandle, tenantId: string, roles: SystemRoleDef[]): Promise<void>;
}
export const ROLE_REPOSITORY = Symbol('ROLE_REPOSITORY');
