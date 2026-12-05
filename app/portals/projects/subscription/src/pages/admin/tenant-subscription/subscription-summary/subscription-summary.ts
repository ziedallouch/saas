import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TagModule } from 'primeng/tag';
import { Subscription } from '../../admin.models';

// Pack, price and current period of a subscription, or a note that there is none.
@Component({
    selector: 'app-subscription-summary',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, TagModule],
    templateUrl: './subscription-summary.html'
})
export class SubscriptionSummary {
    sub = input<Subscription | null>(null);
}
