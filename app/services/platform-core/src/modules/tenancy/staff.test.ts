import { randomUUID } from 'node:crypto';
import type { ErpContext, PlatformRole } from '@erp/contracts';
import { describe, expect, it } from 'vitest';
import type { IdentityProvider, StaffUser } from './application/identity-provider';
import { staff } from './application/staff';

const as = (roles: PlatformRole[], userId = 'me'): ErpContext => ({
  v: 1, requestId: randomUUID(), issuedAt: 0, expiresAt: 1, subject: { userId, username: userId }, platform: { roles },
});
const bob: StaffUser = { id: randomUUID(), email: 'b@x.test', firstName: 'B', lastName: 'X', enabled: true, roles: ['support'] };

function fakeIdp(users: StaffUser[]) {
  const calls: string[] = [];
  const idp = {
    listStaff: async () => users,
    staffUser: async (id: string) => users.find((u) => u.id === id),
    setStaffRoles: async (id: string, roles: PlatformRole[]) => { calls.push(`roles ${id} ${roles}`); },
    setUserEnabled: async (id: string, on: boolean) => { calls.push(`enabled ${id} ${on}`); },
  } as unknown as IdentityProvider;
  return { idp, calls };
}

describe('staff', () => {
  it('is super-admin only', async () => {
    const s = staff(fakeIdp([bob]).idp);
    await expect(s.list(as(['support-write']))).rejects.toMatchObject({ status: 403 });
    await expect(s.setRoles(as(['product-admin']), bob.id, ['support'])).rejects.toMatchObject({ status: 403 });
    expect(await s.list(as(['super-admin']))).toEqual([bob]);
  });

  it('answers 503 without an identity provider', async () => {
    await expect(staff(null).list(as(['super-admin']))).rejects.toMatchObject({ status: 503 });
  });

  it('refuses changes to your own account and to non-staff users, without calling Keycloak', async () => {
    const { idp, calls } = fakeIdp([bob]);
    const s = staff(idp);
    await expect(s.setStatus(as(['super-admin'], bob.id), bob.id, 'disabled')).rejects.toMatchObject({ status: 409 });
    await expect(s.setRoles(as(['super-admin']), randomUUID(), ['support'])).rejects.toMatchObject({ status: 404 });
    expect(calls).toEqual([]);
  });

  it('changes another staff user', async () => {
    const { idp, calls } = fakeIdp([bob]);
    const s = staff(idp);
    await s.setRoles(as(['super-admin']), bob.id, ['pricing-admin']);
    await s.setStatus(as(['super-admin']), bob.id, 'disabled');
    expect(calls).toEqual([`roles ${bob.id} pricing-admin`, `enabled ${bob.id} false`]);
  });
});
