import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { MessageModule } from 'primeng/message';
import { ToastModule } from 'primeng/toast';
import { currentUser } from '@/auth/auth';
import { apiMessage } from '@/api/api-message';
import { AdminApi } from '../admin-api';
import { CatalogModule, Pack, PackVersion, STATUS_LABEL, UnassignedFeature, VersionSubscribers } from '../admin.models';
import { PackDetail } from './pack-detail/pack-detail';
import { PackList } from './pack-list/pack-list';
import { PackSubscribers } from './pack-subscribers/pack-subscribers';
import { UnassignedFeatures } from './unassigned-features/unassigned-features';

// Feature-to-pack assignment. Edits go on a draft version; publishing makes it sellable.
// The backend enforces roles, prerequisites and the super-admin rule for removals — its messages are shown as-is.
@Component({
    selector: 'app-packs',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ConfirmDialogModule, MessageModule, ToastModule, PackDetail, PackList, PackSubscribers, UnassignedFeatures],
    providers: [MessageService, ConfirmationService],
    templateUrl: './packs.html'
})
export class Packs {
    private api = inject(AdminApi);
    private toast = inject(MessageService);
    private confirm = inject(ConfirmationService);
    /** Changing a subscription is super-admin only (backend §11b). */
    canMove = currentUser().roles.includes('super-admin');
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
    /** Tenants per version of the selected pack; null while loading. */
    counts = signal<VersionSubscribers[] | null>(null);

    constructor() {
        this.load().catch((e) => this.error.set(apiMessage(e))).finally(() => this.loading.set(false));
    }

    select(id: string) {
        this.packId.set(id);
        this.selected.set([...(this.latest()?.features ?? [])]);
        this.loadCounts(id);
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

    /** Done by the backend: one prorated, audited change per active tenant; suspended ones are skipped. */
    moveAll(v: PackVersion) {
        const n = this.counts()!.filter((c) => c.versionId !== v.id).reduce((t, c) => t + c.tenants, 0);
        this.confirm.confirm({
            header: `Move to v${v.version}`,
            icon: 'pi pi-exclamation-triangle',
            message: `Move ${n} tenant${n === 1 ? '' : 's'} to ${this.pack()!.name} v${v.version} (${v.price} ${v.currency} / ${v.billingCycle})? Each change is prorated for the rest of its current period. Tenants that are not active are skipped.`,
            acceptButtonProps: { label: 'Move' },
            rejectButtonProps: { label: 'Cancel', text: true },
            accept: async () => {
                this.busy.set(true);
                try {
                    const r = await this.api.moveSubscribers(v.id);
                    const notes = [...r.skipped.map((x) => `${x.name}: ${STATUS_LABEL[x.status]}`), ...r.failed.map((x) => `${x.name}: ${x.message}`)];
                    this.toast.add({
                        severity: r.failed.length ? 'warn' : 'success',
                        summary: `Moved ${r.moved} to v${v.version}` + (notes.length ? `, ${notes.length} not moved` : ''),
                        // shortcut: lists at most 10 names; the rest only counted.
                        detail: notes.slice(0, 10).join(' · ') + (notes.length > 10 ? ' …' : ''),
                        life: notes.length ? 15000 : 4000
                    });
                } catch (e) {
                    this.toast.add({ severity: 'error', summary: 'Not moved', detail: apiMessage(e), life: 6000 });
                } finally {
                    this.busy.set(false);
                    this.loadCounts(this.packId()!);
                }
            }
        });
    }

    private async loadCounts(packId: string) {
        this.counts.set(null);
        const counts = await this.api.subscriberCounts(packId).catch((e) => {
            this.toast.add({ severity: 'error', summary: 'Subscribers not loaded', detail: apiMessage(e), life: 6000 });
            return [];
        });
        if (this.packId() === packId) this.counts.set(counts); // a later selection wins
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
