import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { MessageModule } from 'primeng/message';
import { TagModule } from 'primeng/tag';
import { CatalogModule, PackVersion } from '../../admin.models';

/** One pack's latest version: its features by module, ticked in `selected`; the page saves and publishes. */
@Component({
    selector: 'app-pack-detail',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, CheckboxModule, MessageModule, TagModule],
    templateUrl: './pack-detail.html'
})
export class PackDetail {
    name = input('');
    version = input<PackVersion | null>(null);
    modules = input<CatalogModule[]>([]);
    canEdit = input(false);
    busy = input(false);
    loading = input(false);
    selected = model<string[]>([]);
    newDraft = output();
    save = output<PackVersion>();
    publish = output<PackVersion>();

    editable = computed(() => this.canEdit() && !this.version()?.publishedAt);

    /** Active features, plus deprecated ones this version still holds. */
    visible(m: CatalogModule, v: PackVersion) {
        return m.features.filter((f) => f.status === 'active' || v.features.includes(f.code));
    }

    count(features: { code: string }[]) {
        return features.filter((f) => this.selected().includes(f.code)).length;
    }
}
