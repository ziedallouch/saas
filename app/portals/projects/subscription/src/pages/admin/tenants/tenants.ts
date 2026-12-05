import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectButtonModule } from 'primeng/selectbutton';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { FormsModule } from '@angular/forms';
import { apiMessage } from '@/api/api-message';
import { currentUser } from '@/auth/auth';
import { AdminApi } from '../admin-api';
import { STATUS_LABEL, STATUS_SEVERITY, Tenant, TenantStatus } from '../admin.models';

// Every tenant, from the directory; a row opens the tenant (and its subscription).
@Component({
    selector: 'app-tenants',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, FormsModule, RouterLink, ButtonModule, IconFieldModule, InputIconModule, InputTextModule, MessageModule, SelectButtonModule, TableModule, TagModule],
    templateUrl: './tenants.html'
})
export class Tenants implements OnInit {
    private api = inject(AdminApi);
    private router = inject(Router);
    canCreate = currentUser().roles.includes('super-admin');
    label = (t: Tenant) => STATUS_LABEL[t.status];
    severity = (t: Tenant) => STATUS_SEVERITY[t.status];

    tenants = signal<Tenant[]>([]);
    status = signal<TenantStatus | 'all'>('all');
    statuses = computed(() => [
        { label: `All (${this.tenants().length})`, value: 'all' },
        ...(['active', 'suspended', 'soft_deleted'] as const).map((s) => ({ label: `${STATUS_LABEL[s]} (${this.tenants().filter((t) => t.status === s).length})`, value: s }))
    ]);
    rows = computed(() => (this.status() === 'all' ? this.tenants() : this.tenants().filter((t) => t.status === this.status())));
    loading = signal(true);
    error = signal('');

    async ngOnInit() {
        try {
            this.tenants.set(await this.api.tenants());
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }

    open(t: Tenant) {
        this.router.navigate(['/tenants', t.id]);
    }
}
