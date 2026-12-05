import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SkeletonModule } from 'primeng/skeleton';

export interface Stat { label: string; value: string | number; icon: string; link: string }

@Component({
    selector: 'app-stat-cards',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [RouterLink, SkeletonModule],
    templateUrl: './stat-cards.html'
})
export class StatCards {
    stats = input<Stat[]>([]);
    loading = input(false);
}
