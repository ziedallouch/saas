export type TenantStatus = 'provisioning' | 'active' | 'suspended' | 'soft_deleted';
export type IsolationMode = 'shared' | 'dedicated';
export interface Tenant { id: string; name: string; status: TenantStatus; isolationMode: IsolationMode; createdAt: string }

export const STATUS_LABEL: Record<TenantStatus, string> = { provisioning: 'Database pending', active: 'Active', suspended: 'Suspended', soft_deleted: 'Deleted' };
export const STATUS_SEVERITY: Record<TenantStatus, 'success' | 'warn' | 'danger' | 'info'> = { provisioning: 'info', active: 'success', suspended: 'warn', soft_deleted: 'danger' };

export type PlatformRole = 'super-admin' | 'product-admin' | 'pricing-admin' | 'support' | 'support-write';
/** What each role may do here, as the backend enforces it. */
export const PLATFORM_ROLES: { code: PlatformRole; label: string; hint: string }[] = [
    { code: 'super-admin', label: 'Super admin', hint: 'Everything: tenants, subscriptions, packs and staff' },
    { code: 'product-admin', label: 'Product admin', hint: 'Pack features' },
    { code: 'pricing-admin', label: 'Pricing admin', hint: 'Pack prices' },
    { code: 'support', label: 'Support', hint: 'Read tenants and subscriptions' },
    { code: 'support-write', label: 'Support (write)', hint: 'Also suspends and reactivates tenants' }
];
export const roleLabel = (r: PlatformRole) => PLATFORM_ROLES.find((x) => x.code === r)?.label ?? r;

export interface StaffUser { id: string; email: string; firstName: string; lastName: string; enabled: boolean; roles: PlatformRole[] }
export interface NewStaff { email: string; firstName: string; lastName: string; password: string; roles: PlatformRole[] }

export interface Subscription {
    status: string;
    pack: { code: string; version: number; versionId: string; price: string; currency: string; billingCycle: string };
    currentPeriodStart: string;
    currentPeriodEnd: string;
    proration?: string;
}

export interface PackVersion { id: string; version: number; price: string | null; currency: string | null; billingCycle: string; publishedAt: string | null; features: string[] }
export interface Pack { id: string; code: string; name: string; versions: PackVersion[] }

/** How many tenants are on one version of a pack. */
export interface VersionSubscribers { versionId: string; version: number; tenants: number }
export interface MoveResult { moved: number; skipped: { name: string; status: TenantStatus }[]; failed: { name: string; message: string }[] }

export interface CatalogModule { code: string; name: string; features: { code: string; name: string; status: 'active' | 'deprecated'; requires: string[] }[] }
export interface UnassignedFeature { code: string; name: string }

export interface Provisioned {
    tenant: { id: string; name: string };
    /** null for a dedicated tenant: its admin is added once its database is provisioned. */
    admin: { username: string; created: boolean } | null;
}

export interface PackOption { id: string; label: string }

/** Only the latest published version of each pack is sold — the backend's `sellable` rule. */
export function sellable(packs: Pack[]): PackOption[] {
    return packs.flatMap((p) => {
        const v = p.versions.filter((x) => x.publishedAt).at(-1);
        return v ? [{ id: v.id, label: `${p.name} (${p.code}) v${v.version} — ${v.price} ${v.currency} / ${v.billingCycle}` }] : [];
    });
}
