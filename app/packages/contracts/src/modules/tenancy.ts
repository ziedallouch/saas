import type { TenantStatus } from '../index';
import type { TxHandle } from './tx';

export interface TenantState { status: TenantStatus; isolationMode: 'shared' | 'dedicated' }
export interface TenancyApi { state(tx: TxHandle): Promise<TenantState | null> }   // the RLS-visible tenant
export const TENANCY_API = Symbol('TENANCY_API');
