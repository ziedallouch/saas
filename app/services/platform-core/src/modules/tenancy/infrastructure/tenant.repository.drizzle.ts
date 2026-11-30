import type { TenantState, TenantStatus, TxHandle } from '@erp/contracts';
import { sql } from 'drizzle-orm';
import { dbOf } from '../../../shared/infrastructure/db';
import type { Tenant, TenantRepository } from '../application/tenant.repository';
import { tenant } from './schema';

// Every call runs on the caller's tenant transaction, so RLS leaves exactly one row visible (or none):
// no WHERE on id is needed, and none could reach another tenant.

const columns = {
  id: tenant.id, name: tenant.name, status: tenant.status, isolationMode: tenant.isolationMode,
  statusChangedAt: tenant.statusChangedAt, createdAt: tenant.createdAt,
};

export class DrizzleTenantRepository implements TenantRepository {
  async get(tx: TxHandle): Promise<Tenant | undefined> {
    const [t] = await dbOf(tx).select(columns).from(tenant);
    return t;
  }

  async state(tx: TxHandle): Promise<TenantState | null> {
    const [t] = await dbOf(tx).select({ status: tenant.status, isolationMode: tenant.isolationMode }).from(tenant);
    return t ?? null;
  }

  async lockStatus(tx: TxHandle): Promise<TenantStatus> {
    const [t] = await dbOf(tx).select({ status: tenant.status }).from(tenant).for('update');
    return t.status;
  }

  async setStatus(tx: TxHandle, to: TenantStatus): Promise<Tenant> {
    const [t] = await dbOf(tx).update(tenant).set({ status: to, statusChangedAt: sql`now()` }).returning(columns);
    return t;
  }

  async insert(tx: TxHandle, id: string, name: string): Promise<void> {
    await dbOf(tx).insert(tenant).values({ id, name });
  }
}
