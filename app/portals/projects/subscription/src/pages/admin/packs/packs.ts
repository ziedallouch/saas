import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MessageService } from 'primeng/api';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SkeletonModule } from 'primeng/skeleton';
import { TagModule } from 'primeng/tag';
import { ToastModule } from 'primeng/toast';
import { TooltipModule } from 'primeng/tooltip';
import { currentUser } from '@/auth/auth';
import { apiMessage } from '@/api/api-message';
import { AdminApi } from '../admin-api';
import { CatalogModule, Pack, PackVersion, UnassignedFeature } from '../admin.models';

// Feature-to-pack assignment. Edits go on a draft version; publishing makes it sellable.
// The backend enforces roles, prerequisites and the super-admin rule for removals — its messages are shown as-is.
@Component({
    selector: 'app-packs',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, CheckboxModule, IconFieldModule, InputIconModule, InputTextModule, MessageModule, SkeletonModule, TagModule, ToastModule, TooltipModule],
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
    showUnassigned = signal(false);
    query = signal('');
    shownPacks = computed(() => {
        const q = this.query().trim().toLowerCase();
        return q ? this.packs().filter((p) => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)) : this.packs();
    });
    packId = signal<string | null>(null);
    pack = computed(() => this.packs().find((p) => p.id === this.packId()) ?? null);
    latest = computed(() => this.pack()?.versions.at(-1) ?? null);
    editable = computed(() => this.canEdit && !this.latest()?.publishedAt);
    selected: string[] = [];
    error = signal('');
    loading = signal(true);
    busy = signal(false);

    constructor() {
        this.load().catch((e) => this.error.set(apiMessage(e))).finally(() => this.loading.set(false));
    }

    select(id: string) {
        this.packId.set(id);
        this.selected = [...(this.latest()?.features ?? [])];
    }

    /** Active features, plus deprecated ones this version still holds. */
    visible(m: CatalogModule, v: PackVersion) {
        return m.features.filter((f) => f.status === 'active' || v.features.includes(f.code));
    }

    count(features: { code: string }[]) {
        return features.filter((f) => this.selected.includes(f.code)).length;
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
