import { randomUUID } from 'node:crypto';
import type { ErpContext } from '@erp/contracts';
import { describe, expect, it } from 'vitest';
import type { TenantTx } from '../../shared/tenant-tx';
import type { TenantRepository } from './application/tenant.repository';
import { tenantUsers } from './application/tenant-users';

// Keycloak not configured (IDENTITY_PROVIDER null): changes answer 503 before touching the
// database; the list does not need Keycloak.
const admin: ErpContext = {
  v: 1, requestId: randomUUID(), issuedAt: 0, expiresAt: 1, subject: { userId: 'u', username: 'u' },
  tenant: { tenantId: randomUUID(), isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {}, admin: true },
};
const tx = { run: async (_ctx: ErpContext, fn: (tx: never) => unknown) => fn(undefined as never) } as unknown as TenantTx;
const repo = { users: async () => [] } as unknown as TenantRepository;
const access = { onTenantCreated: async () => {}, assignments: async () => [] };
const users = tenantUsers(tx, repo, null, access, { bust: async () => {}, bustPermissions: async () => {} });

describe('tenantUsers without an identity provider', () => {
  it('answers 503 to create and setStatus, and still lists', async () => {
    const ada = { email: 'a@a.test', firstName: 'A', lastName: 'L', password: 'temporary1' };
    await expect(users.create(admin, ada)).rejects.toMatchObject({ status: 503, code: 'UNAVAILABLE' });
    await expect(users.setStatus(admin, randomUUID(), 'disabled')).rejects.toMatchObject({ status: 503, code: 'UNAVAILABLE' });
    expect(await users.list(admin)).toEqual([]);
  });
});
