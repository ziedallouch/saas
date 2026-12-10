import { randomUUID } from 'node:crypto';
import type { ErpContext } from '@erp/contracts';
import { describe, expect, it } from 'vitest';
import type { TenantTx } from '../../shared/tenant-tx';
import type { IdentityProvider } from './application/identity-provider';
import type { TenantRepository } from './application/tenant.repository';
import { tenantUsers } from './application/tenant-users';

const admin: ErpContext = {
  v: 1, requestId: randomUUID(), issuedAt: 0, expiresAt: 1, subject: { userId: 'u', username: 'u' },
  tenant: { tenantId: randomUUID(), isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {}, admin: true },
};
const ada = { email: 'a@a.test', firstName: 'A', lastName: 'L', password: 'temporary1' };
const tx = { run: async (_ctx: ErpContext, fn: (tx: never) => unknown) => fn(undefined as never) } as unknown as TenantTx;
const access = { onTenantCreated: async () => {}, assignments: async () => [], permissionHolders: async () => [], roles: async () => [], disabled: async () => [] };
const noCache = { bust: async () => {}, bustPermissions: async () => {} };
const quiet = { error: () => {} };

// Keycloak not configured (IDENTITY_PROVIDER null): changes answer 503 before touching the
// database; the list does not need Keycloak.
describe('tenantUsers without an identity provider', () => {
  it('answers 503 to create and setStatus, and still lists', async () => {
    const users = tenantUsers(tx, { users: async () => [] } as unknown as TenantRepository, null, access, noCache, quiet);
    await expect(users.create(admin, ada)).rejects.toMatchObject({ status: 503, code: 'UNAVAILABLE' });
    await expect(users.setStatus(admin, randomUUID(), 'disabled')).rejects.toMatchObject({ status: 503, code: 'UNAVAILABLE' });
    expect(await users.list(admin)).toEqual([]);
  });
});

describe('tenantUsers compensation', () => {
  it('rethrows the insert error and logs the orphan when disabling it fails too', async () => {
    const logged: string[] = [];
    const idp = {
      createTenantUser: async () => 'kc-1',
      setUserEnabled: async () => { throw new Error('keycloak down'); },
    } as unknown as IdentityProvider;
    const repo = { insertUser: async () => { throw new Error('insert failed'); } } as unknown as TenantRepository;
    const users = tenantUsers(tx, repo, idp, access, noCache, { error: (m) => logged.push(m) });

    await expect(users.create(admin, ada)).rejects.toThrow('insert failed');
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('kc-1');
    expect(logged[0]).toContain(admin.tenant!.tenantId);
    expect(logged[0]).toContain('keycloak down');
  });
});
