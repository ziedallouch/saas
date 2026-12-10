import type { Scope } from '../index';
import type { TxHandle } from './tx';

export interface RoleAssignment { userId: string; roleId: string; roleName: string; scope: Scope }

export interface AccessApi {
  onTenantCreated(tenantId: string, tx: TxHandle): Promise<void>;
  /** Every role assignment visible on this tenant transaction, ordered by role name. */
  assignments(tx: TxHandle): Promise<RoleAssignment[]>;
  /** Active users holding the permission through a role, each with their widest scope. */
  permissionHolders(permission: string, tx: TxHandle): Promise<{ userId: string; scope: Scope }[]>;
  /** Ordered by name, each with its permissions ordered by code. */
  roles(tx: TxHandle): Promise<{ id: string; name: string; permissions: string[] }[]>;
  /** Those of the given logins that are disabled in this tenant (the rule permissionHolders applies). */
  disabled(userIds: string[], tx: TxHandle): Promise<string[]>;
}
export const ACCESS_API = Symbol('ACCESS_API');
