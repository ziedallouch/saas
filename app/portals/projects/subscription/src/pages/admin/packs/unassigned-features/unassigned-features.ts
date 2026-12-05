import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { TagModule } from 'primeng/tag';
import { TooltipModule } from 'primeng/tooltip';
import { UnassignedFeature } from '../../admin.models';

/** Warns about features no published pack sells; the list stays collapsed until asked for. */
@Component({
    selector: 'app-unassigned-features',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ButtonModule, MessageModule, TagModule, TooltipModule],
    templateUrl: './unassigned-features.html'
})
export class UnassignedFeatures {
    features = input<UnassignedFeature[]>([]);
    showUnassigned = signal(false);
}
