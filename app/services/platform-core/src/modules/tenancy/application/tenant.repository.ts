import type { TenantState, TenantStatus, TxHandle } from '@erp/contracts';

export interface Tenant {
  id: string;
  name: string;
  status: TenantStatus;
  isolationMode: string;
  statusChangedAt: Date;
  createdAt: Date;
}

/** Every call runs on the caller's tenant transaction (TenantTx): RLS shows exactly one tenant, or none. */
export interface TenantRepository {
  get(tx: TxHandle): Promise<Tenant | undefined>;
  state(tx: TxHandle): Promise<TenantState | null>;
  /** The status, locked for this transaction: two concurrent transitions must not both pass the check. */
  lockStatus(tx: TxHandle): Promise<TenantStatus>;
  setStatus(tx: TxHandle, to: TenantStatus): Promise<Tenant>;
  insert(tx: TxHandle, id: string, name: string): Promise<void>;
}
export const TENANT_REPOSITORY = Symbol('TENANT_REPOSITORY');
