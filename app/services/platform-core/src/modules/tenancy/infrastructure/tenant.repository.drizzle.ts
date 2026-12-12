import type { TenantState, TenantStatus, TxHandle } from '@erp/contracts';
import { asc, eq, sql } from 'drizzle-orm';
import { dbOf } from '../../../shared/infrastructure/db';
import type { Tenant, TenantRepository, TenantUser, TenantUserStatus } from '../application/tenant.repository';
import { tenant, tenantUser } from './schema';

// Every call runs on the caller's tenant transaction, so RLS leaves exactly one tenant row visible
// (or none): no WHERE on id is needed, and none could reach another tenant. Likewise a user id
// from another tenant is simply not found.

const columns = {
  id: tenant.id, name: tenant.name, status: tenant.status, isolationMode: tenant.isolationMode,
  statusChangedAt: tenant.statusChangedAt, createdAt: tenant.createdAt,
};
const userColumns = {
  id: tenantUser.id, email: tenantUser.email, firstName: tenantUser.firstName, lastName: tenantUser.lastName,
  status: tenantUser.status, createdAt: tenantUser.createdAt,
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

  async insert(tx: TxHandle, id: string, name: string, location?: { server: 'main'; dbName: string }): Promise<void> {
    await dbOf(tx).insert(tenant).values(location
      ? { id, name, isolationMode: 'dedicated', status: 'provisioning', dbServer: location.server, dbName: location.dbName }
      : { id, name });
  }

  users(tx: TxHandle): Promise<TenantUser[]> {
    return dbOf(tx).select(userColumns).from(tenantUser).orderBy(asc(tenantUser.lastName), asc(tenantUser.firstName), asc(tenantUser.email));
  }

  async user(tx: TxHandle, id: string): Promise<TenantUser | undefined> {
    const [u] = await dbOf(tx).select(userColumns).from(tenantUser).where(eq(tenantUser.id, id));
    return u;
  }

  async insertUser(tx: TxHandle, u: Omit<TenantUser, 'status' | 'createdAt'>): Promise<boolean> {
    // tenant_id from the SET LOCAL: a row for another tenant fails RLS WITH CHECK.
    const rows = await dbOf(tx).insert(tenantUser).values({ ...u, tenantId: sql`current_setting('app.tenant_id')::uuid` })
      .onConflictDoNothing().returning({ id: tenantUser.id });
    return rows.length > 0;
  }

  async setUserStatus(tx: TxHandle, id: string, status: TenantUserStatus): Promise<TenantUser> {
    const [u] = await dbOf(tx).update(tenantUser).set({ status }).where(eq(tenantUser.id, id)).returning(userColumns);
    return u;
  }
}
