import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputTextModule } from 'primeng/inputtext';
import { SkeletonModule } from 'primeng/skeleton';
import { TagModule } from 'primeng/tag';
import { TooltipModule } from 'primeng/tooltip';
import { Pack } from '../../admin.models';

/** Searchable pack list; emits the pack picked. The latest version's tag shows published or draft. */
@Component({
    selector: 'app-pack-list',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, IconFieldModule, InputIconModule, InputTextModule, SkeletonModule, TagModule, TooltipModule],
    templateUrl: './pack-list.html'
})
export class PackList {
    packs = input<Pack[]>([]);
    selectedId = input<string | null>(null);
    loading = input(false);
    select = output<string>();

    query = signal('');
    shownPacks = computed(() => {
        const q = this.query().trim().toLowerCase();
        return q ? this.packs().filter((p) => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)) : this.packs();
    });
}
