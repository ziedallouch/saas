export interface TenantAdminRef { userId: string; username: string; created: boolean }

/** The tenant's group and its first tenant-admin in the IdP (Keycloak); idempotent. */
export interface IdentityProvider {
  provisionTenantAdmin(tenantId: string, email: string): Promise<TenantAdminRef>;
}
/** null when ERP_KEYCLOAK_URL is unset: provisioning then answers 503, the rest works. */
export const IDENTITY_PROVIDER = Symbol('IDENTITY_PROVIDER');
