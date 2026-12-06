import type { TenantStatus } from '../index';
import type { TxHandle } from './tx';

export interface TenantState { status: TenantStatus; isolationMode: 'shared' | 'dedicated' }
/** A sign-in account of the tenant; id is the Keycloak `sub`, what an employee record links to. */
export interface TenantLogin { id: string; email: string; firstName: string; lastName: string; status: 'active' | 'disabled' }
export interface TenancyApi {
  state(tx: TxHandle): Promise<TenantState | null>;   // the RLS-visible tenant
  /** The tenant's logins, ordered by last then first name. */
  logins(tx: TxHandle): Promise<TenantLogin[]>;
  /** Whether id is one of the RLS-visible tenant's logins (any status). */
  hasLogin(tx: TxHandle, id: string): Promise<boolean>;
}
export const TENANCY_API = Symbol('TENANCY_API');
