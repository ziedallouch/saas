import type { ErpContext } from '../index';

export interface SubscriptionView {
  id: string; status: string;
  pack: { code: string; version: number; versionId: string; price: string; currency: string; billingCycle: string };
  currentPeriodStart: Date; currentPeriodEnd: Date;
}
export interface CommerceApi { subscribe(ctx: ErpContext, packVersionId: string): Promise<SubscriptionView> }
export const COMMERCE_API = Symbol('COMMERCE_API');
