import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MessageService } from 'primeng/api';
import { MessageModule } from 'primeng/message';
import { ToastModule } from 'primeng/toast';
import { currentUser } from '@/auth/auth';
import { apiMessage } from '@/api/api-message';
import { AdminApi } from '../admin-api';
import { CatalogModule, Pack, PackVersion, UnassignedFeature } from '../admin.models';
import { PackDetail } from './pack-detail/pack-detail';
import { PackList } from './pack-list/pack-list';
import { UnassignedFeatures } from './unassigned-features/unassigned-features';

// Feature-to-pack assignment. Edits go on a draft version; publishing makes it sellable.
// The backend enforces roles, prerequisites and the super-admin rule for removals — its messages are shown as-is.
@Component({
    selector: 'app-packs',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MessageModule, ToastModule, PackDetail, PackList, UnassignedFeatures],
    providers: [MessageService],
    templateUrl: './packs.html'
})
export class Packs {
    private api = inject(AdminApi);
    private toast = inject(MessageService);
    canEdit = currentUser().roles.some((r) => r === 'super-admin' || r === 'product-admin');

    packs = signal<Pack[]>([]);
    modules = signal<CatalogModule[]>([]);
    unassigned = signal<UnassignedFeature[]>([]);
    packId = signal<string | null>(null);
    pack = computed(() => this.packs().find((p) => p.id === this.packId()) ?? null);
    latest = computed(() => this.pack()?.versions.at(-1) ?? null);
    selected = signal<string[]>([]);
    error = signal('');
    loading = signal(true);
    busy = signal(false);

    constructor() {
        this.load().catch((e) => this.error.set(apiMessage(e))).finally(() => this.loading.set(false));
    }

    select(id: string) {
        this.packId.set(id);
        this.selected.set([...(this.latest()?.features ?? [])]);
    }

    newDraft() {
        return this.run(() => this.api.newDraft(this.packId()!), 'Draft created from the latest version.');
    }

    save(v: PackVersion) {
        return this.run(() => this.api.savePackFeatures(v.id, this.selected()), 'Features saved.');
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
        if (packs.length) this.select(packs[0].id);
    }

    /** Every pack write returns the whole pack; refresh it, and the unassigned list, which publishing changes. */
    private async run(req: () => Promise<Pack>, done: string) {
        this.busy.set(true);
        try {
            const pack = await req();
            this.packs.update((ps) => ps.map((p) => (p.id === pack.id ? pack : p)));
            this.select(pack.id);
            this.toast.add({ severity: 'success', summary: done, life: 4000 });
            this.unassigned.set(await this.api.unassignedFeatures());
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }
}
