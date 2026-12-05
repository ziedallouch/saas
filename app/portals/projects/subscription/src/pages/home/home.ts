import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MessageModule } from 'primeng/message';
import { SkeletonModule } from 'primeng/skeleton';
import { TagModule } from 'primeng/tag';
import { apiMessage } from '@/api/api-message';
import { currentUser } from '@/auth/auth';
import { AdminApi } from '../admin/admin-api';
import { Pack, roleLabel, STATUS_LABEL, STATUS_SEVERITY, Tenant } from '../admin/admin.models';

// Landing page: headline counts, the newest tenants, and shortcuts to what the caller's roles allow.
@Component({
    selector: 'app-home',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, RouterLink, MessageModule, SkeletonModule, TagModule],
    templateUrl: './home.html'
})
export class Home implements OnInit {
    private api = inject(AdminApi);
    user = currentUser();
    roles = this.user.roles.map((r) => roleLabel(r as never)).join(', ');
    superAdmin = this.user.roles.includes('super-admin');
    label = STATUS_LABEL;
    severity = STATUS_SEVERITY;

    tenants = signal<Tenant[]>([]);
    packs = signal<Pack[]>([]);
    loading = signal(true);
    error = signal('');

    stats = computed(() => {
        const t = this.tenants();
        const published = this.packs().filter((p) => p.versions.some((v) => v.publishedAt)).length;
        return [
            { label: 'Tenants', value: t.length, icon: 'pi-building', link: '/tenants' },
            { label: 'Active', value: t.filter((x) => x.status === 'active').length, icon: 'pi-check-circle', link: '/tenants' },
            { label: 'Suspended', value: t.filter((x) => x.status === 'suspended').length, icon: 'pi-pause-circle', link: '/tenants' },
            { label: 'Packs on sale', value: `${published} / ${this.packs().length}`, icon: 'pi-box', link: '/packs' }
        ];
    });
    newest = computed(() => [...this.tenants()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5));
    actions = [
        ...(this.superAdmin ? [{ label: 'New tenant', hint: 'Create a tenant, its subscription and first admin', icon: 'pi-plus', link: '/new-tenant' }] : []),
        { label: 'Tenants', hint: 'Find a tenant and its subscription', icon: 'pi-building', link: '/tenants' },
        { label: 'Packs', hint: 'Features in each pack, drafts and publishing', icon: 'pi-box', link: '/packs' },
        ...(this.superAdmin ? [{ label: 'Staff', hint: 'Who can use this portal', icon: 'pi-users', link: '/staff' }] : [])
    ];

    async ngOnInit() {
        try {
            const [tenants, packs] = await Promise.all([this.api.tenants(), this.api.packs()]);
            this.tenants.set(tenants);
            this.packs.set(packs);
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }
}
