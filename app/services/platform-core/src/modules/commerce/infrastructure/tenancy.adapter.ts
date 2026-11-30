import type { TenancyApi, TenantState, TxHandle } from '@erp/contracts';
import { sql } from 'drizzle-orm';
import { dbOf } from '../../../shared/infrastructure/db';

// shortcut: temporary TENANCY_API until the tenancy module exists (Task 5 replaces it). Raw SQL on
// purpose, listed in architecture/no-sql.ts LEGACY: commerce must not define a Drizzle table for
// platform.tenant, which tenancy owns.
export const tenancyAdapter: TenancyApi = {
  async state(tx: TxHandle): Promise<TenantState | null> {
    // RLS shows only the transaction's own tenant.
    const r = await dbOf(tx).execute<TenantState & Record<string, unknown>>(sql`SELECT status, isolation_mode AS "isolationMode" FROM platform.tenant`);
    return r.rows[0] ?? null;
  },
};
