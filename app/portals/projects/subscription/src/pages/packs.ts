import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom, type Observable } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { TagModule } from 'primeng/tag';
import { currentUser, GATEWAY_URL } from '@/auth/auth';

interface PackVersion { id: string; version: number; price: string | null; currency: string | null; billingCycle: string; publishedAt: string | null; features: string[] }
interface Pack { id: string; code: string; name: string; versions: PackVersion[] }
interface CatalogModule { code: string; name: string; features: { code: string; name: string; status: 'active' | 'deprecated'; requires: string[] }[] }

// Feature-to-pack assignment. Edits go on a draft version; publishing makes it sellable.
// The backend enforces roles, prerequisites and the super-admin rule for removals — its messages are shown as-is.
@Component({
    selector: 'app-packs',
    imports: [FormsModule, ButtonModule, CheckboxModule, MessageModule, SelectModule, TagModule],
    template: `
        <div class="card">
            <div class="font-semibold text-xl mb-2">Unassigned features</div>
            <p class="text-muted-color m-0 mb-3">Registered, active, and in no published pack — entitled to nobody.</p>
            @for (f of unassigned(); track f.code) {
                <p-tag [value]="f.name + ' (' + f.code + ')'" severity="warn" styleClass="mr-2 mb-2" />
            } @empty {
                <p class="m-0">None.</p>
            }
        </div>

        <div class="card">
            <div class="font-semibold text-xl mb-4">Pack features</div>
            @if (error()) {
                <p-message severity="error" styleClass="mb-4">{{ error() }}</p-message>
            }
            @if (notice()) {
                <p-message severity="success" styleClass="mb-4">{{ notice() }}</p-message>
            }
            <p-select [options]="packOptions()" [ngModel]="packId()" (ngModelChange)="select($event)" optionLabel="label" optionValue="id" [filter]="true" filterBy="label" placeholder="Pack" class="w-96" />

            @if (latest(); as v) {
                <div class="flex flex-wrap items-center gap-3 mt-4">
                    <span class="text-lg font-semibold">v{{ v.version }}</span>
                    <p-tag [value]="v.publishedAt ? 'published' : 'draft'" [severity]="v.publishedAt ? 'success' : 'info'" />
                    <span class="text-muted-color">{{ v.price ?? 'no price' }} {{ v.currency ?? '' }} / {{ v.billingCycle }}</span>
                </div>

                @for (m of modules(); track m.code) {
                    <div class="font-semibold mt-4 mb-2">{{ m.name }}</div>
                    @for (f of m.features; track f.code) {
                        @if (f.status === 'active' || v.features.includes(f.code)) {
                            <div class="flex items-center gap-2 py-1">
                                <p-checkbox [inputId]="f.code" [value]="f.code" [(ngModel)]="selected" [disabled]="!editable()" />
                                <label [for]="f.code">{{ f.name }} <span class="text-muted-color text-sm">{{ f.code }}</span></label>
                                @if (f.status === 'deprecated') {
                                    <p-tag value="deprecated" severity="danger" />
                                }
                                @if (f.requires.length) {
                                    <span class="text-muted-color text-sm">requires {{ f.requires.join(', ') }}</span>
                                }
                            </div>
                        }
                    }
                }

                @if (canEdit) {
                    <div class="flex flex-wrap gap-2 mt-4">
                        @if (v.publishedAt) {
                            <p-button label="New draft" icon="pi pi-copy" [disabled]="busy()" (onClick)="newDraft()" />
                        } @else {
                            <p-button label="Save features" icon="pi pi-save" [disabled]="busy()" (onClick)="save(v)" />
                            <p-button label="Publish" icon="pi pi-send" severity="secondary" [disabled]="busy()" (onClick)="publish(v)" />
                        }
                    </div>
                } @else {
                    <p class="text-muted-color mt-4">Only super-admin or product-admin can change a pack's features.</p>
                }
            }
        </div>
    `
})
export class Packs {
    private http = inject(HttpClient);
    canEdit = currentUser().roles.some((r) => r === 'super-admin' || r === 'product-admin');

    packs = signal<Pack[]>([]);
    modules = signal<CatalogModule[]>([]);
    unassigned = signal<{ code: string; name: string }[]>([]);
    packOptions = computed(() => this.packs().map((p) => ({ id: p.id, label: `${p.name} (${p.code})` })));
    packId = signal<string | null>(null);
    latest = computed(() => this.packs().find((p) => p.id === this.packId())?.versions.at(-1) ?? null);
    editable = computed(() => this.canEdit && !this.latest()?.publishedAt);
    selected: string[] = [];
    error = signal('');
    notice = signal('');
    busy = signal(false);

    constructor() {
        this.load().catch((e) => this.error.set(message(e)));
    }

    select(id: string) {
        this.packId.set(id);
        this.selected = [...(this.latest()?.features ?? [])];
        this.error.set('');
        this.notice.set('');
    }

    newDraft() {
        return this.run(this.http.post<Pack>(`${GATEWAY_URL}/admin/packs/${this.packId()}/versions`, {}), 'Draft created from the latest version.');
    }

    save(v: PackVersion) {
        return this.run(this.http.put<Pack>(`${GATEWAY_URL}/admin/pack-versions/${v.id}/features`, { features: this.selected }), 'Features saved.');
    }

    publish(v: PackVersion) {
        return this.run(this.http.post<Pack>(`${GATEWAY_URL}/admin/pack-versions/${v.id}/publish`, {}), `v${v.version} published — new subscriptions can buy it.`);
    }

    private async load() {
        const [packs, modules, unassigned] = await Promise.all([
            firstValueFrom(this.http.get<Pack[]>(`${GATEWAY_URL}/admin/packs`)),
            firstValueFrom(this.http.get<CatalogModule[]>(`${GATEWAY_URL}/catalog`)),
            firstValueFrom(this.http.get<{ code: string; name: string }[]>(`${GATEWAY_URL}/admin/catalog/unassigned-features`))
        ]);
        this.packs.set(packs);
        this.modules.set(modules);
        this.unassigned.set(unassigned);
    }

    /** Every pack write returns the whole pack; refresh it, and the unassigned list, which publishing changes. */
    private async run(req: Observable<Pack>, done: string) {
        this.busy.set(true);
        this.error.set('');
        this.notice.set('');
        try {
            const pack = await firstValueFrom(req);
            this.packs.update((ps) => ps.map((p) => (p.id === pack.id ? pack : p)));
            this.select(pack.id);
            this.notice.set(done);
            this.unassigned.set(await firstValueFrom(this.http.get<{ code: string; name: string }[]>(`${GATEWAY_URL}/admin/catalog/unassigned-features`)));
        } catch (e) {
            this.error.set(message(e));
        } finally {
            this.busy.set(false);
        }
    }
}

/** The API's own message, as-is (400/403/409 explain themselves). */
function message(e: unknown) {
    return e instanceof HttpErrorResponse ? (e.error?.error?.message ?? `request failed (${e.status})`) : String(e);
}
