import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { apiMessage } from '@/api/api-message';
import { currentUser } from '@/auth/auth';
import { AdminApi } from '../admin-api';
import { PackOption, Provisioned, sellable } from '../admin.models';

// Signup: one call creates the tenant, its subscription, its Keycloak group and first tenant-admin.
@Component({
    selector: 'app-new-tenant',
    imports: [FormsModule, RouterLink, ButtonModule, InputTextModule, MessageModule, SelectModule],
    templateUrl: './new-tenant.html',
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class NewTenant {
    private api = inject(AdminApi);
    canCreate = currentUser().roles.includes('super-admin');

    name = '';
    packVersionId: string | null = null;
    adminEmail = '';
    versions = signal<PackOption[]>([]);
    busy = signal(false);
    loadingPacks = signal(true);
    error = signal('');
    done = signal<Provisioned | null>(null);
    steps = [
        { title: 'Tenant created', hint: 'Active, with the default roles.' },
        { title: 'Subscription started', hint: 'On the pack version you choose.' },
        { title: 'Admin invited', hint: 'Keycloak asks them to verify the email and set a password. An existing account is reused.' }
    ];

    constructor() {
        this.api.packs().then(
            (packs) => this.versions.set(sellable(packs)),
            (e) => this.error.set(apiMessage(e))
        ).finally(() => this.loadingPacks.set(false));
    }

    async create() {
        this.busy.set(true);
        this.error.set('');
        try {
            this.done.set(await this.api.provisionTenant({ name: this.name.trim(), packVersionId: this.packVersionId, adminEmail: this.adminEmail.trim() }));
            this.name = '';
            this.packVersionId = null;
            this.adminEmail = '';
        } catch (e) {
            // A partial failure names the tenant it already created; the message says so as-is.
            this.error.set(apiMessage(e));
        } finally {
            this.busy.set(false);
        }
    }
}
