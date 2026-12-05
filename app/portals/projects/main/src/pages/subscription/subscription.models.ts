export interface Subscription {
    status: string;
    pack: { code: string; version: number; price: string; currency: string; billingCycle: string };
    currentPeriodStart: string;
    currentPeriodEnd: string;
}

export interface CatalogModule { code: string; name: string; features: { code: string; name: string }[] }

export interface Entitlement { features: string[] }
