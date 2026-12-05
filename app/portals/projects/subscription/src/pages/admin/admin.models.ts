export interface Tenant { id: string; name: string; status: string }

export interface Subscription {
    status: string;
    pack: { code: string; version: number; versionId: string; price: string; currency: string; billingCycle: string };
    currentPeriodStart: string;
    currentPeriodEnd: string;
    proration?: string;
}

export interface PackVersion { id: string; version: number; price: string | null; currency: string | null; billingCycle: string; publishedAt: string | null; features: string[] }
export interface Pack { id: string; code: string; name: string; versions: PackVersion[] }

export interface CatalogModule { code: string; name: string; features: { code: string; name: string; status: 'active' | 'deprecated'; requires: string[] }[] }
export interface UnassignedFeature { code: string; name: string }

export interface Provisioned {
    tenant: { id: string; name: string };
    admin: { username: string; created: boolean };
}

export interface PackOption { id: string; label: string }

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only the latest published version of each pack is sold — the backend's `sellable` rule. */
export function sellable(packs: Pack[]): PackOption[] {
    return packs.flatMap((p) => {
        const v = p.versions.filter((x) => x.publishedAt).at(-1);
        return v ? [{ id: v.id, label: `${p.name} (${p.code}) v${v.version} — ${v.price} ${v.currency} / ${v.billingCycle}` }] : [];
    });
}
