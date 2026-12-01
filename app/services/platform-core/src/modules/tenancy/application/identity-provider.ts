export interface TenantAdminRef { userId: string; username: string; created: boolean }
export interface NewTenantUser { email: string; firstName: string; lastName: string; password: string }

/** The tenant's group and its users in the IdP (Keycloak). */
export interface IdentityProvider {
  /** The group and its first tenant-admin; idempotent. */
  provisionTenantAdmin(tenantId: string, email: string): Promise<TenantAdminRef>;
  /** A plain user in the tenant's group, password temporary; 409 when the email exists. Returns its id (`sub`). */
  createTenantUser(tenantId: string, u: NewTenantUser): Promise<string>;
  /** Disabling also ends the user's sessions. */
  setUserEnabled(userId: string, enabled: boolean): Promise<void>;
}
/** null when ERP_KEYCLOAK_URL is unset: provisioning and user changes then answer 503, the rest works. */
export const IDENTITY_PROVIDER = Symbol('IDENTITY_PROVIDER');
