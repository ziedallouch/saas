import type { TenancyApi } from '@erp/contracts';
import type { TenantRepository } from './tenant.repository';

/** The RLS-visible tenant's status and isolation mode, on the caller's open transaction. */
export const tenancyApi = (repo: TenantRepository): TenancyApi => ({
  state: (tx) => repo.state(tx),
  logins: async (tx) => (await repo.users(tx)).map(({ id, email, firstName, lastName, status }) => ({ id, email, firstName, lastName, status })),
  hasLogin: async (tx, id) => !!(await repo.user(tx, id)),
});
