import type { PlatformRole } from '@erp/contracts';

export interface TenantAdminRef { userId: string; username: string; created: boolean }
export interface NewTenantUser { email: string; firstName: string; lastName: string; password: string }
export interface NewStaffUser extends NewTenantUser { roles: PlatformRole[] }
/** A platform staff login: holds at least one platform role and is in no tenant group. */
export interface StaffUser { id: string; email: string; firstName: string; lastName: string; enabled: boolean; roles: PlatformRole[] }

/** The tenant's group and its users in the IdP (Keycloak). */
export interface IdentityProvider {
  /** The group and its first tenant-admin; idempotent. */
  provisionTenantAdmin(tenantId: string, email: string): Promise<TenantAdminRef>;
  /** A plain user in the tenant's group, password temporary; 409 when the email exists. Returns its id (`sub`). */
  createTenantUser(tenantId: string, u: NewTenantUser): Promise<string>;
  /** Disabling also ends the user's sessions. */
  setUserEnabled(userId: string, enabled: boolean): Promise<void>;
  /** Every user holding a platform role, ordered by email. */
  listStaff(): Promise<StaffUser[]>;
  /** undefined unless the user holds a platform role and is in no group (never both: Task_Plan decisions). */
  staffUser(userId: string): Promise<StaffUser | undefined>;
  /** Password temporary; 409 when the email exists. Returns its id. */
  createStaff(u: NewStaffUser): Promise<string>;
  /** Replaces the user's platform roles; other realm roles are left alone. */
  setStaffRoles(userId: string, roles: PlatformRole[]): Promise<void>;
}
/** null when ERP_KEYCLOAK_URL is unset: provisioning and user changes then answer 503, the rest works. */
export const IDENTITY_PROVIDER = Symbol('IDENTITY_PROVIDER');
