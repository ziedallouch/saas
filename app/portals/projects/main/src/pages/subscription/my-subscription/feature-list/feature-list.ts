import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { CatalogModule } from '../../subscription.models';

// Every catalog feature, grouped by module; those outside the pack are greyed out.
@Component({
    selector: 'app-feature-list',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './feature-list.html'
})
export class FeatureList {
    modules = input<CatalogModule[]>([]);
    included = input(new Set<string>());
}
