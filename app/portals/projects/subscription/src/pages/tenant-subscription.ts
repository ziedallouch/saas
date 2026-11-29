import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { currentUser, GATEWAY_URL } from '@/auth/auth';

interface Tenant { id: string; name: string; status: string }
interface Subscription {
    status: string;
    pack: { code: string; version: number; versionId: string; price: string; currency: string; billingCycle: string };
    currentPeriodStart: string;
    currentPeriodEnd: string;
    proration?: string;
}
interface PackVersion { id: string; version: number; price: string | null; currency: string | null; billingCycle: string; publishedAt: string | null; features: string[] }
export interface Pack { code: string; name: string; versions: PackVersion[] }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only the latest published version of each pack is sold — the backend's `sellable` rule. */
export function sellable(packs: Pack[]) {
    return packs.flatMap((p) => {
        const v = p.versions.filter((x) => x.publishedAt).at(-1);
        return v ? [{ id: v.id, label: `${p.name} (${p.code}) v${v.version} — ${v.price} ${v.currency} / ${v.billingCycle}` }] : [];
    });
}

// Open a tenant by id: there is no tenant list until Q12 (listing tenants crosses RLS).
@Component({
    selector: 'app-tenant-subscription',
    imports: [FormsModule, ButtonModule, InputTextModule, MessageModule, SelectModule],
    template: `
        <div class="card">
            <div class="font-semibold text-xl mb-4">Tenant subscription</div>
            <form class="flex flex-wrap gap-2 items-center" (ngSubmit)="open()">
                <input pInputText name="id" [(ngModel)]="id" placeholder="Tenant id (uuid)" class="w-96" aria-label="Tenant id" />
                <p-button type="submit" label="Open" icon="pi pi-search" [disabled]="!validId()" />
            </form>

            @if (error()) {
                <p-message severity="error" styleClass="mt-4">{{ error() }}</p-message>
            }
            @if (notice()) {
                <p-message severity="success" styleClass="mt-4">{{ notice() }}</p-message>
            }

            @if (tenant(); as t) {
                <div class="mt-6">
                    <div class="text-lg font-semibold">{{ t.name }}</div>
                    <div class="text-muted-color">{{ t.id }} · {{ t.status }}</div>
                </div>

                <div class="mt-4">
                    @if (sub(); as s) {
                        <p class="m-0">
                            On <b>{{ s.pack.code }} v{{ s.pack.version }}</b> — {{ s.pack.price }} {{ s.pack.currency }} / {{ s.pack.billingCycle }}, {{ s.status }}
                        </p>
                        <p class="text-muted-color m-0 mt-1">Period {{ s.currentPeriodStart.slice(0, 10) }} → {{ s.currentPeriodEnd.slice(0, 10) }}</p>
                    } @else {
                        <p class="m-0">No subscription yet.</p>
                    }
                </div>

                @if (canChange) {
                    <div class="flex flex-wrap gap-2 items-center mt-4">
                        <p-select [options]="versions()" [(ngModel)]="target" optionLabel="label" optionValue="id" [filter]="true" filterBy="label" placeholder="Pack version" class="w-[28rem]" />
                        <p-button [label]="sub() ? 'Change pack' : 'Assign'" [disabled]="!target || busy()" (onClick)="save()" />
                    </div>
                } @else {
                    <p class="text-muted-color mt-4">Only super-admin can assign or change a subscription.</p>
                }
            }
        </div>
    `
})
export class TenantSubscription {
    private http = inject(HttpClient);
    canChange = currentUser().roles.includes('super-admin');

    id = '';
    target: string | null = null;
    tenant = signal<Tenant | null>(null);
    sub = signal<Subscription | null>(null);
    versions = signal<{ id: string; label: string }[]>([]);
    error = signal('');
    notice = signal('');
    busy = signal(false);
    validId = () => UUID.test(this.id.trim());

    constructor() {
        // New tenant links here with ?id=.
        const id = inject(ActivatedRoute).snapshot.queryParamMap.get('id');
        if (id) {
            this.id = id;
            if (this.validId()) this.open();
        }
    }

    private headers = computed(() => new HttpHeaders({ 'x-erp-acting-on': this.tenant()?.id ?? '' }));

    async open() {
        const id = this.id.trim();
        this.reset();
        // The gateway only honours the acting-on header for staff; the backend checks it matches the path.
        const headers = new HttpHeaders({ 'x-erp-acting-on': id });
        try {
            const [t, packs] = await Promise.all([
                firstValueFrom(this.http.get<Tenant>(`${GATEWAY_URL}/admin/tenants/${id}`, { headers })),
                firstValueFrom(this.http.get<Pack[]>(`${GATEWAY_URL}/admin/packs`))
            ]);
            this.versions.set(sellable(packs));
            this.sub.set(await firstValueFrom(this.http.get<Subscription>(`${GATEWAY_URL}/admin/tenants/${id}/subscription`, { headers })).catch((e) => {
                if (e instanceof HttpErrorResponse && e.status === 404) return null;
                throw e;
            }));
            this.tenant.set(t);
        } catch (e) {
            this.error.set(message(e));
        }
    }

    async save() {
        const t = this.tenant()!;
        const url = `${GATEWAY_URL}/admin/tenants/${t.id}/subscription`;
        const body = { packVersionId: this.target };
        this.busy.set(true);
        this.error.set('');
        this.notice.set('');
        try {
            const s = await firstValueFrom(
                this.sub() ? this.http.put<Subscription>(url, body, { headers: this.headers() }) : this.http.post<Subscription>(url, body, { headers: this.headers() })
            );
            this.sub.set(s);
            this.target = null;
            this.notice.set(s.proration !== undefined ? `Pack changed. Proration: ${s.proration} ${s.pack.currency}` : 'Subscription assigned.');
        } catch (e) {
            this.error.set(message(e));
        } finally {
            this.busy.set(false);
        }
    }

    private reset() {
        this.tenant.set(null);
        this.sub.set(null);
        this.target = null;
        this.error.set('');
        this.notice.set('');
    }
}

/** The API's own message, as-is (403/409 explain themselves). */
function message(e: unknown) {
    return e instanceof HttpErrorResponse ? (e.error?.error?.message ?? `request failed (${e.status})`) : String(e);
}
