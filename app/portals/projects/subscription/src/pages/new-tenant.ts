import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { currentUser, GATEWAY_URL } from '@/auth/auth';
import { Pack, sellable } from './tenant-subscription';

interface Provisioned {
    tenant: { id: string; name: string };
    admin: { username: string; created: boolean };
}

// Signup: one call creates the tenant, its subscription, its Keycloak group and first tenant-admin.
@Component({
    selector: 'app-new-tenant',
    imports: [FormsModule, RouterLink, ButtonModule, InputTextModule, MessageModule, SelectModule],
    template: `
        <div class="card">
            <div class="font-semibold text-xl mb-4">New tenant</div>
            @if (!canCreate) {
                <p class="text-muted-color m-0">Only super-admin can create a tenant.</p>
            } @else {
                <form class="flex flex-col gap-4 max-w-xl" (ngSubmit)="create()">
                    <label class="flex flex-col gap-2">
                        <span>Company name</span>
                        <input pInputText name="name" [(ngModel)]="name" maxlength="200" required />
                    </label>
                    <label class="flex flex-col gap-2">
                        <span>Pack</span>
                        <p-select name="pack" [options]="versions()" [(ngModel)]="packVersionId" optionLabel="label" optionValue="id" [filter]="true" filterBy="label" placeholder="Pack version" />
                    </label>
                    <label class="flex flex-col gap-2">
                        <span>Admin email</span>
                        <input pInputText name="email" type="email" [(ngModel)]="adminEmail" required />
                    </label>
                    <div>
                        <p-button type="submit" label="Create tenant" icon="pi pi-plus" [disabled]="!name.trim() || !packVersionId || !adminEmail.trim() || busy()" [loading]="busy()" />
                    </div>
                </form>
            }

            @if (error()) {
                <p-message severity="error" styleClass="mt-4">{{ error() }}</p-message>
            }
            @if (done(); as d) {
                <p-message severity="success" styleClass="mt-4">
                    <div>
                        <b>{{ d.tenant.name }}</b> created — id {{ d.tenant.id }}.
                        Admin {{ d.admin.username }} {{ d.admin.created ? 'created; Keycloak asks them to verify the email and set a password' : 'already existed and was added' }}.
                        <a class="underline ml-1" [routerLink]="['/tenant-subscription']" [queryParams]="{ id: d.tenant.id }">Open its subscription</a>
                    </div>
                </p-message>
            }
        </div>
    `
})
export class NewTenant {
    private http = inject(HttpClient);
    canCreate = currentUser().roles.includes('super-admin');

    name = '';
    packVersionId: string | null = null;
    adminEmail = '';
    versions = signal<{ id: string; label: string }[]>([]);
    busy = signal(false);
    error = signal('');
    done = signal<Provisioned | null>(null);

    constructor() {
        firstValueFrom(this.http.get<Pack[]>(`${GATEWAY_URL}/admin/packs`)).then(
            (packs) => this.versions.set(sellable(packs)),
            (e) => this.error.set(message(e))
        );
    }

    async create() {
        this.busy.set(true);
        this.error.set('');
        this.done.set(null);
        try {
            const body = { name: this.name.trim(), packVersionId: this.packVersionId, adminEmail: this.adminEmail.trim() };
            this.done.set(await firstValueFrom(this.http.post<Provisioned>(`${GATEWAY_URL}/admin/tenants/provision`, body)));
            this.name = '';
            this.packVersionId = null;
            this.adminEmail = '';
        } catch (e) {
            // A partial failure names the tenant it already created; the message says so as-is.
            this.error.set(message(e));
        } finally {
            this.busy.set(false);
        }
    }
}

function message(e: unknown) {
    return e instanceof HttpErrorResponse ? (e.error?.error?.message ?? `request failed (${e.status})`) : String(e);
}
