import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MessageModule } from 'primeng/message';
import { TagModule } from 'primeng/tag';
import { Subscription } from '../../subscription.models';

// undefined while loading, null when the tenant has no subscription.
@Component({
    selector: 'app-subscription-card',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MessageModule, TagModule],
    templateUrl: './subscription-card.html'
})
export class SubscriptionCard {
    sub = input<Subscription | null | undefined>(undefined);
    error = input('');
}
