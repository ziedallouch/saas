import type { ErpContext, PlatformRole } from '@erp/contracts';
import { apiError } from '../../../shared/errors';
import { requirePlatformRole } from '../../../shared/platform-role';
import type { IdentityProvider, NewStaffUser, StaffUser } from './identity-provider';

// Platform staff (the subscription portal's users). Keycloak is the only store: staff are not
// tenant data and have no row. Super-admin only, since a platform role reaches every tenant.

export interface Staff {
  list(ctx: ErpContext): Promise<StaffUser[]>;
  create(ctx: ErpContext, u: NewStaffUser): Promise<StaffUser>;
  setRoles(ctx: ErpContext, id: string, roles: PlatformRole[]): Promise<StaffUser>;
  setStatus(ctx: ErpContext, id: string, status: 'active' | 'disabled'): Promise<StaffUser>;
}
export const STAFF = Symbol('STAFF');

/** idp is null when Keycloak is not configured: everything answers 503. */
export function staff(idp: IdentityProvider | null): Staff {
  const ready = (ctx: ErpContext): IdentityProvider => {
    requirePlatformRole(ctx, ['super-admin']);
    if (!idp) throw apiError(503, 'UNAVAILABLE', 'identity provider not configured (ERP_KEYCLOAK_URL)');
    return idp;
  };
  /** A staff user other than the caller: changing your own roles or status could lock the platform out. */
  const target = async (ctx: ErpContext, id: string) => {
    const kc = ready(ctx);
    if (id === ctx.subject.userId) throw apiError(409, 'CONFLICT', 'you cannot change your own account');
    if (!(await kc.staffUser(id))) throw apiError(404, 'NOT_FOUND', 'staff user not found');
    return kc;
  };
  const reread = async (kc: IdentityProvider, id: string) => (await kc.staffUser(id))!;

  return {
    async list(ctx) {
      return ready(ctx).listStaff();
    },

    async create(ctx, u) {
      const kc = ready(ctx);
      return reread(kc, await kc.createStaff(u));
    },

    async setRoles(ctx, id, roles) {
      const kc = await target(ctx, id);
      await kc.setStaffRoles(id, roles);
      return reread(kc, id);
    },

    async setStatus(ctx, id, status) {
      const kc = await target(ctx, id);
      await kc.setUserEnabled(id, status === 'active');
      return reread(kc, id);
    },
  };
}
