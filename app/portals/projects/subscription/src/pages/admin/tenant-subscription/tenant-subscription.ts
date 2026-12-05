import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { SkeletonModule } from 'primeng/skeleton';
import { TagModule } from 'primeng/tag';
import { ToastModule } from 'primeng/toast';
import { apiMessage } from '@/api/api-message';
import { currentUser } from '@/auth/auth';
import { AdminApi } from '../admin-api';
import { PackOption, sellable, STATUS_LABEL, STATUS_SEVERITY, Subscription, Tenant } from '../admin.models';

// One tenant (route tenants/:id) and its subscription; super-admin assigns or changes the pack.
@Component({
    selector: 'app-tenant-subscription',
    imports: [DatePipe, FormsModule, RouterLink, ButtonModule, MessageModule, SelectModule, SkeletonModule, TagModule, ToastModule],
    providers: [MessageService],
    templateUrl: './tenant-subscription.html',
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class TenantSubscription implements OnInit {
    private api = inject(AdminApi);
    private toast = inject(MessageService);
    canChange = currentUser().roles.includes('super-admin');
    label = STATUS_LABEL;
    severity = STATUS_SEVERITY;

    id = signal(inject(ActivatedRoute).snapshot.paramMap.get('id')!);
    target: string | null = null;
    tenant = signal<Tenant | null>(null);
    sub = signal<Subscription | null>(null);
    versions = signal<PackOption[]>([]);
    loading = signal(true);
    error = signal('');
    busy = signal(false);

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

    async save() {
        this.busy.set(true);
        try {
            const s = await this.api.saveSubscription(this.id(), this.target, !!this.sub());
            this.sub.set(s);
            this.target = null;
            const detail = s.proration !== undefined ? `Proration: ${s.proration} ${s.pack.currency}` : `${s.pack.code} v${s.pack.version}`;
            this.toast.add({ severity: 'success', summary: s.proration !== undefined ? 'Pack changed' : 'Subscription assigned', detail, life: 5000 });
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }
}
