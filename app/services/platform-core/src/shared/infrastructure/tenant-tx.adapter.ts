import { Inject, Injectable } from '@nestjs/common';
import type { ErpContext, TxHandle } from '@erp/contracts';
import { TenantConnectionProvider } from '@erp/nest-platform';
import type { TenantTx } from '../tenant-tx';

// The handle is the PoolClient that TenantConnectionProvider opened (RLS + SET LOCAL);
// only dbOf() in this folder turns it back into something queryable.
@Injectable()
export class TenantTxAdapter implements TenantTx {
  constructor(@Inject(TenantConnectionProvider) private readonly db: TenantConnectionProvider) {}

  run<T>(ctx: ErpContext, fn: (tx: TxHandle) => Promise<T>, opts?: { snapshot?: boolean }): Promise<T> {
    return this.db.run(ctx, (c) => fn(c as unknown as TxHandle), opts);
  }

  runCentral<T>(ctx: ErpContext, fn: (tx: TxHandle) => Promise<T>): Promise<T> {
    return this.db.runCentral(ctx, (c) => fn(c as unknown as TxHandle));
  }

  runForNewTenant<T>(ctx: ErpContext, tenantId: string, fn: (tx: TxHandle) => Promise<T>): Promise<T> {
    return this.db.runForNewTenant(ctx, tenantId, (c) => fn(c as unknown as TxHandle));
  }
}
