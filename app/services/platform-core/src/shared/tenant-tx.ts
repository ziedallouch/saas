import type { ErpContext, TxHandle } from '@erp/contracts';

/** The application's door to tenant data: every use case gets its transaction here, never from pg. */
export interface TenantTx {
  run<T>(ctx: ErpContext, fn: (tx: TxHandle) => Promise<T>, opts?: { snapshot?: boolean }): Promise<T>;
  /** The tenant's rows that live only in the shared database (tenant record, subscription). */
  runCentral<T>(ctx: ErpContext, fn: (tx: TxHandle) => Promise<T>): Promise<T>;
  runForNewTenant<T>(ctx: ErpContext, tenantId: string, fn: (tx: TxHandle) => Promise<T>): Promise<T>;
}
export const TENANT_TX = Symbol('TENANT_TX');
