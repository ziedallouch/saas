import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputTextModule } from 'primeng/inputtext';
import { SelectButtonModule } from 'primeng/selectbutton';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { STATUS_LABEL, STATUS_SEVERITY, Tenant, TenantStatus } from '../../admin.models';

// The tenant table with its status filter and search; a row click emits open.
@Component({
    selector: 'app-tenant-table',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, FormsModule, RouterLink, ButtonModule, IconFieldModule, InputIconModule, InputTextModule, SelectButtonModule, TableModule, TagModule],
    templateUrl: './tenant-table.html'
})
export class TenantTable {
    tenants = input<Tenant[]>([]);
    loading = input(false);
    canCreate = input(false);
    open = output<Tenant>();
    label = (t: Tenant) => STATUS_LABEL[t.status];
    severity = (t: Tenant) => STATUS_SEVERITY[t.status];

    status = signal<TenantStatus | 'all'>('all');
    statuses = computed(() => [
        { label: `All (${this.tenants().length})`, value: 'all' },
        ...(['provisioning', 'active', 'suspended', 'soft_deleted'] as const).map((s) => ({ label: `${STATUS_LABEL[s]} (${this.tenants().filter((t) => t.status === s).length})`, value: s }))
    ]);
    rows = computed(() => (this.status() === 'all' ? this.tenants() : this.tenants().filter((t) => t.status === this.status())));
}
