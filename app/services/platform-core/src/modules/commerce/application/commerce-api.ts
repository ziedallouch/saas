import type { CommerceApi } from '@erp/contracts';
import type { Subscriptions } from './subscriptions';

/** What other modules may ask of commerce (in-process today, HTTP later): tenancy assigns the first subscription. */
export const commerceApi = (subs: Subscriptions): CommerceApi => ({ subscribe: (ctx, packVersionId) => subs.subscribe(ctx, packVersionId) });
