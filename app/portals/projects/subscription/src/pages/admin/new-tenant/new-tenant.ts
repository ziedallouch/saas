import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { apiMessage } from '@/api/api-message';
import { currentUser } from '@/auth/auth';
import { AdminApi } from '../admin-api';
import { IsolationMode, PackOption, Provisioned as ProvisionResult, sellable } from '../admin.models';
import { ProvisionSteps } from './provision-steps/provision-steps';
import { Provisioned } from './provisioned/provisioned';
import { NewTenantInput, TenantForm } from './tenant-form/tenant-form';

// Signup: one call creates the tenant, its subscription, its Keycloak group and first tenant-admin.
@Component({
    selector: 'app-new-tenant',
    imports: [Provisioned, ProvisionSteps, TenantForm],
    templateUrl: './new-tenant.html',
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class NewTenant {
    private api = inject(AdminApi);
    canCreate = currentUser().roles.includes('super-admin');

    versions = signal<PackOption[]>([]);
    busy = signal(false);
    loadingPacks = signal(true);
    error = signal('');
    done = signal<ProvisionResult | null>(null);
    mode = signal<IsolationMode>('shared');

    constructor() {
        this.api.packs().then(
            (packs) => this.versions.set(sellable(packs)),
            (e) => this.error.set(apiMessage(e))
        ).finally(() => this.loadingPacks.set(false));
    }

    async create(body: NewTenantInput) {
        this.busy.set(true);
        this.error.set('');
        try {
            this.done.set(await this.api.provisionTenant(body));
        } catch (e) {
            // A partial failure names the tenant it already created; the message says so as-is.
            this.error.set(apiMessage(e));
        } finally {
            this.busy.set(false);
        }
    }
}
