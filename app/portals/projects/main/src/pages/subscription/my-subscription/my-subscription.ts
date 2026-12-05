import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { apiMessage } from '@/api/api-message';
import { SubscriptionApi } from '../subscription-api';
import { CatalogModule, Subscription } from '../subscription.models';
import { FeatureList } from './feature-list/feature-list';
import { SubscriptionCard } from './subscription-card/subscription-card';

// Read-only: changing pack is super-admin only (Q13), there is no self-service endpoint.
@Component({
    selector: 'app-my-subscription',
    imports: [FeatureList, SubscriptionCard],
    templateUrl: './my-subscription.html',
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class MySubscription {
    private api = inject(SubscriptionApi);
    sub = signal<Subscription | null | undefined>(undefined);
    modules = signal<CatalogModule[]>([]);
    included = signal(new Set<string>());
    error = signal('');

    constructor() {
        this.load();
    }

    private async load() {
        try {
            const [sub, catalog, ent] = await Promise.all([this.api.subscription(), this.api.catalog(), this.api.entitlement()]);
            this.included.set(new Set(ent.features));
            this.modules.set(catalog);
            this.sub.set(sub);
        } catch (e) {
            this.error.set(apiMessage(e));
        }
    }
}
