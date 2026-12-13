import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { TagModule } from 'primeng/tag';
import { PackVersion, VersionSubscribers } from '../../admin.models';

/** How many tenants are on each version of the pack, and moving those on other versions to the latest. */
@Component({
    selector: 'app-pack-subscribers',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ButtonModule, TagModule],
    templateUrl: './pack-subscribers.html'
})
export class PackSubscribers {
    /** null while loading. */
    counts = input<VersionSubscribers[] | null>(null);
    /** The pack's latest version; only a published one can be moved to. */
    latest = input<PackVersion | null>(null);
    canMove = input(false);
    busy = input(false);
    moveAll = output<PackVersion>();

    target = computed(() => (this.latest()?.publishedAt ? this.latest() : null));
    total = computed(() => (this.counts() ?? []).reduce((n, c) => n + c.tenants, 0));
    /** Tenants on another version, suspended ones included: the move skips those and says so. */
    behind = computed(() => (this.counts() ?? []).filter((c) => c.versionId !== this.target()?.id).reduce((n, c) => n + c.tenants, 0));
    newestFirst = computed(() => [...(this.counts() ?? [])].reverse());
}
