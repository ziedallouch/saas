import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { SkeletonModule } from 'primeng/skeleton';
import { ToastModule } from 'primeng/toast';
import { apiMessage } from '@/api/api-message';
import { currentUser } from '@/auth/auth';
import { AdminApi } from '../admin-api';
import { PackOption, Provisioned, sellable, Subscription, Tenant } from '../admin.models';
import { AdminUser } from './admin-user/admin-user';
import { PackAssign } from './pack-assign/pack-assign';
import { SubscriptionSummary } from './subscription-summary/subscription-summary';
import { TenantHeader } from './tenant-header/tenant-header';

// One tenant (route tenants/:id) and its subscription; super-admin assigns or changes the pack.
@Component({
    selector: 'app-tenant-subscription',
    imports: [RouterLink, ButtonModule, MessageModule, SkeletonModule, ToastModule, AdminUser, PackAssign, SubscriptionSummary, TenantHeader],
    providers: [MessageService],
    templateUrl: './tenant-subscription.html',
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class TenantSubscription implements OnInit {
    private api = inject(AdminApi);
    private toast = inject(MessageService);
    canChange = currentUser().roles.includes('super-admin');

    id = signal(inject(ActivatedRoute).snapshot.paramMap.get('id')!);
    target = signal<string | null>(null);
    tenant = signal<Tenant | null>(null);
    sub = signal<Subscription | null>(null);
    versions = signal<PackOption[]>([]);
    loading = signal(true);
    error = signal('');
    busy = signal(false);
    adminEmail = signal('');
    admin = signal<Provisioned['admin']>(null);
    adminBusy = signal(false);

    async ngOnInit() {
        try {
            const [t, packs, sub] = await Promise.all([this.api.tenant(this.id()), this.api.packs(), this.api.subscription(this.id())]);
            this.versions.set(sellable(packs));
            this.sub.set(sub);
            this.tenant.set(t);
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }

    copyId() {
        navigator.clipboard.writeText(this.id()).then(() => this.toast.add({ severity: 'info', summary: 'Tenant id copied', life: 2000 }));
    }

    async createAdmin(email: string) {
        this.adminBusy.set(true);
        try {
            this.admin.set(await this.api.provisionAdmin(this.id(), email));
            this.adminEmail.set('');
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Admin not created', detail: apiMessage(e), life: 6000 });
        } finally {
            this.adminBusy.set(false);
        }
    }

    async save(target: string) {
        this.busy.set(true);
        try {
            const s = await this.api.saveSubscription(this.id(), target, !!this.sub());
            this.sub.set(s);
            this.target.set(null);
            const detail = s.proration !== undefined ? `Proration: ${s.proration} ${s.pack.currency}` : `${s.pack.code} v${s.pack.version}`;
            this.toast.add({ severity: 'success', summary: s.proration !== undefined ? 'Pack changed' : 'Subscription assigned', detail, life: 5000 });
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }
}
