import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { TagModule } from 'primeng/tag';
import { currentUser } from '@/auth/auth';
import { apiMessage } from '@/api/api-message';
import { AdminApi } from '../admin-api';
import { CatalogModule, Pack, PackVersion, UnassignedFeature } from '../admin.models';

// Feature-to-pack assignment. Edits go on a draft version; publishing makes it sellable.
// The backend enforces roles, prerequisites and the super-admin rule for removals — its messages are shown as-is.
@Component({
    selector: 'app-packs',
    imports: [FormsModule, ButtonModule, CheckboxModule, MessageModule, SelectModule, TagModule],
    templateUrl: './packs.html'
})
export class Packs {
    private api = inject(AdminApi);
    canEdit = currentUser().roles.some((r) => r === 'super-admin' || r === 'product-admin');

    packs = signal<Pack[]>([]);
    modules = signal<CatalogModule[]>([]);
    unassigned = signal<UnassignedFeature[]>([]);
    packOptions = computed(() => this.packs().map((p) => ({ id: p.id, label: `${p.name} (${p.code})` })));
    packId = signal<string | null>(null);
    latest = computed(() => this.packs().find((p) => p.id === this.packId())?.versions.at(-1) ?? null);
    editable = computed(() => this.canEdit && !this.latest()?.publishedAt);
    selected: string[] = [];
    error = signal('');
    notice = signal('');
    busy = signal(false);

    constructor() {
        this.load().catch((e) => this.error.set(apiMessage(e)));
    }

    select(id: string) {
        this.packId.set(id);
        this.selected = [...(this.latest()?.features ?? [])];
        this.error.set('');
        this.notice.set('');
    }

    newDraft() {
        return this.run(() => this.api.newDraft(this.packId()!), 'Draft created from the latest version.');
    }

    save(v: PackVersion) {
        return this.run(() => this.api.savePackFeatures(v.id, this.selected), 'Features saved.');
    }

    publish(v: PackVersion) {
        return this.run(() => this.api.publishPackVersion(v.id), `v${v.version} published — new subscriptions can buy it.`);
    }

    private async load() {
        const [packs, modules, unassigned] = await Promise.all([
            this.api.packs(),
            this.api.catalog(),
            this.api.unassignedFeatures()
        ]);
        this.packs.set(packs);
        this.modules.set(modules);
        this.unassigned.set(unassigned);
    }

    /** Every pack write returns the whole pack; refresh it, and the unassigned list, which publishing changes. */
    private async run(req: () => Promise<Pack>, done: string) {
        this.busy.set(true);
        this.error.set('');
        this.notice.set('');
        try {
            const pack = await req();
            this.packs.update((ps) => ps.map((p) => (p.id === pack.id ? pack : p)));
            this.select(pack.id);
            this.notice.set(done);
            this.unassigned.set(await this.api.unassignedFeatures());
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.busy.set(false);
        }
    }
}
