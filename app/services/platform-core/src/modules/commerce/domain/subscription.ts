import type { SubscriptionView } from '@erp/contracts';
import { CommerceConflict } from './pack';

// A tenant has one subscription (Documentation §5), pinned to the pack version it bought.

export type Subscription = SubscriptionView;

type Terms = { currency: string | null; billingCycle: string };

/** The billing period a subscription starts with, as a Postgres interval. */
export const periodLength = (billingCycle: string) => (billingCycle === 'yearly' ? '1 year' : '1 month');

export function assertSameTerms(current: Terms, target: Terms) {
  // shortcut: no cross-currency or monthly↔yearly change yet; needs a period reset rule (Q13).
  if (current.currency !== target.currency || current.billingCycle !== target.billingCycle) {
    throw new CommerceConflict('changing currency or billing cycle is not supported');
  }
}
