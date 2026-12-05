import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { apiMessage } from '@/api/api-message';
import { currentUser } from '@/auth/auth';
import { AdminApi } from '../admin-api';
import { PackOption, sellable, Subscription, Tenant, UUID } from '../admin.models';

// Open a tenant by id: there is no tenant list until Q12 (listing tenants crosses RLS).
@Component({
    selector: 'app-tenant-subscription',
    imports: [FormsModule, ButtonModule, InputTextModule, MessageModule, SelectModule],
    templateUrl: './tenant-subscription.html',
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class TenantSubscription {
    private api = inject(AdminApi);
    canChange = currentUser().roles.includes('super-admin');

    id = '';
    target: string | null = null;
    tenant = signal<Tenant | null>(null);
    sub = signal<Subscription | null>(null);
    versions = signal<PackOption[]>([]);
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

    async open() {
        const id = this.id.trim();
        this.reset();
        try {
            const [t, packs] = await Promise.all([this.api.tenant(id), this.api.packs()]);
            this.versions.set(sellable(packs));
            this.sub.set(await this.api.subscription(id));
            this.tenant.set(t);
        } catch (e) {
            this.error.set(apiMessage(e));
        }
    }

    async save() {
        const t = this.tenant()!;
        this.busy.set(true);
        this.error.set('');
        this.notice.set('');
        try {
            const s = await this.api.saveSubscription(t.id, this.target, !!this.sub());
            this.sub.set(s);
            this.target = null;
            this.notice.set(s.proration !== undefined ? `Pack changed. Proration: ${s.proration} ${s.pack.currency}` : 'Subscription assigned.');
        } catch (e) {
            this.error.set(apiMessage(e));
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
