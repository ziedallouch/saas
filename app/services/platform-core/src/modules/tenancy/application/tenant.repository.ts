import type { IsolationMode, TenantState, TenantStatus, TxHandle } from '@erp/contracts';

export interface Tenant {
  id: string;
  name: string;
  status: TenantStatus;
  isolationMode: IsolationMode;
  statusChangedAt: Date;
  createdAt: Date;
}

export type TenantUserStatus = 'active' | 'disabled';
export interface TenantUser {
  id: string; // Keycloak `sub`
  email: string;
  firstName: string;
  lastName: string;
  status: TenantUserStatus;
  createdAt: Date;
}

/** Every call runs on the caller's tenant transaction (TenantTx): RLS shows exactly one tenant, or none. */
export interface TenantRepository {
  get(tx: TxHandle): Promise<Tenant | undefined>;
  state(tx: TxHandle): Promise<TenantState | null>;
  /** The status, locked for this transaction: two concurrent transitions must not both pass the check. */
  lockStatus(tx: TxHandle): Promise<TenantStatus>;
  setStatus(tx: TxHandle, to: TenantStatus): Promise<Tenant>;
  /** location: a dedicated tenant's database; the row then starts 'provisioning'. */
  insert(tx: TxHandle, id: string, name: string, location?: { server: 'main'; dbName: string }): Promise<void>;
  /** The tenant's users, ordered by last then first name. */
  users(tx: TxHandle): Promise<TenantUser[]>;
  /** undefined when this tenant cannot see it. */
  user(tx: TxHandle, id: string): Promise<TenantUser | undefined>;
  /** false when the id or the email is already in this tenant (nothing written). */
  insertUser(tx: TxHandle, u: Omit<TenantUser, 'status' | 'createdAt'>): Promise<boolean>;
  setUserStatus(tx: TxHandle, id: string, status: TenantUserStatus): Promise<TenantUser>;
}
export const TENANT_REPOSITORY = Symbol('TENANT_REPOSITORY');
