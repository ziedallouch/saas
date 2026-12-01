import type { Scope } from '../index';
import type { TxHandle } from './tx';

export interface RoleAssignment { userId: string; roleId: string; roleName: string; scope: Scope }

export interface AccessApi {
  onTenantCreated(tenantId: string, tx: TxHandle): Promise<void>;
  /** Every role assignment visible on this tenant transaction, ordered by role name. */
  assignments(tx: TxHandle): Promise<RoleAssignment[]>;
}
export const ACCESS_API = Symbol('ACCESS_API');
