import type { TxHandle } from './tx';

export interface AccessApi { onTenantCreated(tenantId: string, tx: TxHandle): Promise<void> }
export const ACCESS_API = Symbol('ACCESS_API');
