import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { MessageModule } from 'primeng/message';
import { TagModule } from 'primeng/tag';
import { GATEWAY_URL } from '@/auth/auth';

interface Subscription {
    status: string;
    pack: { code: string; version: number; price: string; currency: string; billingCycle: string };
    currentPeriodStart: string;
    currentPeriodEnd: string;
}
interface CatalogModule { code: string; name: string; features: { code: string; name: string }[] }

// Read-only: changing pack is super-admin only (Q13), there is no self-service endpoint.
@Component({
    selector: 'app-my-subscription',
    imports: [MessageModule, TagModule],
    template: `
        <div class="card">
            <div class="font-semibold text-xl mb-4">My subscription</div>
            @if (error()) {
                <p-message severity="error">{{ error() }}</p-message>
            } @else if (sub(); as s) {
                <div class="flex flex-wrap items-center gap-3">
                    <span class="text-lg font-semibold">{{ s.pack.code }} v{{ s.pack.version }}</span>
                    <p-tag [value]="s.status" [severity]="s.status === 'active' ? 'success' : 'warn'" />
                </div>
                <p class="m-0 mt-2">{{ s.pack.price }} {{ s.pack.currency }} / {{ s.pack.billingCycle }}</p>
                <p class="text-muted-color m-0 mt-1">Started {{ s.currentPeriodStart.slice(0, 10) }} · current period ends {{ s.currentPeriodEnd.slice(0, 10) }}</p>
            } @else if (sub() === null) {
                <p class="m-0">No subscription yet. Contact your provider to choose a pack.</p>
            } @else {
                <p class="m-0 text-muted-color">Loading…</p>
            }
        </div>

        @if (modules().length) {
            <div class="card">
                <div class="font-semibold text-xl mb-4">Features</div>
                @for (m of modules(); track m.code) {
                    <div class="font-semibold mt-4 mb-2">{{ m.name }}</div>
                    <ul class="list-none p-0 m-0">
                        @for (f of m.features; track f.code) {
                            <li class="flex items-center gap-2 py-1" [class.opacity-50]="!included().has(f.code)">
                                <i class="pi" [class.pi-check]="included().has(f.code)" [class.text-primary]="included().has(f.code)" [class.pi-lock]="!included().has(f.code)"></i>
                                <span>{{ f.name }}</span>
                                @if (!included().has(f.code)) {
                                    <span class="text-muted-color text-sm">— not in your pack</span>
                                }
                            </li>
                        }
                    </ul>
                }
            </div>
        }
    `
})
export class MySubscription {
    private http = inject(HttpClient);
    sub = signal<Subscription | null | undefined>(undefined);
    modules = signal<CatalogModule[]>([]);
    included = signal(new Set<string>());
    error = signal('');

    constructor() {
        this.load();
    }

    private async load() {
        try {
            const [sub, catalog, ent] = await Promise.all([
                firstValueFrom(this.http.get<Subscription>(`${GATEWAY_URL}/subscription`)).catch((e) => {
                    if (e instanceof HttpErrorResponse && e.status === 404) return null;
                    throw e;
                }),
                firstValueFrom(this.http.get<CatalogModule[]>(`${GATEWAY_URL}/catalog`)),
                firstValueFrom(this.http.get<{ features: string[] }>(`${GATEWAY_URL}/entitlement`))
            ]);
            this.included.set(new Set(ent.features));
            this.modules.set(catalog);
            this.sub.set(sub);
        } catch (e) {
            this.error.set(e instanceof HttpErrorResponse ? (e.error?.error?.message ?? `request failed (${e.status})`) : String(e));
        }
    }
}
