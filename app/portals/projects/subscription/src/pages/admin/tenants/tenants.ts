import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { Router } from '@angular/router';
import { MessageModule } from 'primeng/message';
import { apiMessage } from '@/api/api-message';
import { currentUser } from '@/auth/auth';
import { AdminApi } from '../admin-api';
import { Tenant } from '../admin.models';
import { TenantTable } from './tenant-table/tenant-table';

// Every tenant, from the directory; a row opens the tenant (and its subscription).
@Component({
    selector: 'app-tenants',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MessageModule, TenantTable],
    templateUrl: './tenants.html'
})
export class Tenants implements OnInit {
    private api = inject(AdminApi);
    private router = inject(Router);
    canCreate = currentUser().roles.includes('super-admin');

    tenants = signal<Tenant[]>([]);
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
