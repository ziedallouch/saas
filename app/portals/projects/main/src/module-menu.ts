import { HttpClient } from '@angular/common/http';
import { computed, inject, signal } from '@angular/core';
import { currentUser, GATEWAY_URL } from '@/auth/auth';

type Status = 'available' | 'locked';
interface Navigation { modules: { code: string; label: string; status: Status; items: { code: string; label: string; route: string; status: Status }[] }[] }

// The manifests declare no icons; a module item without one here gets a plain dot.
const ICONS: Record<string, string> = { hr: 'pi-users', 'hr.employees': 'pi-users', 'hr.departments': 'pi-sitemap', 'hr.leave': 'pi-calendar', 'hr.missions': 'pi-briefcase', 'hr.attendance': 'pi-clock', 'hr.planning': 'pi-calendar-clock', 'hr.report': 'pi-chart-bar' };
const icon = (key: string) => `pi pi-fw ${ICONS[key] ?? 'pi-circle'}`;

/**
 * The fixed workspace section plus one section per module, from GET /me/navigation, which applies the manifests:
 * no permission → absent, feature not in the pack → locked (shown with a lock, leading to My subscription).
 * The menu only guides: every route is still guarded by the API.
 */
export function tenantMenu(workspace: any[]) {
    return () => {
        const modules = signal<Navigation['modules']>([]);
        inject(HttpClient)
            .get<Navigation>(`${GATEWAY_URL}/me/navigation`)
            .subscribe({ next: (n) => modules.set(n.modules), error: () => modules.set([]) });
        // Fixed, not from the manifests; the API still refuses anyone who is not tenant-admin.
        const admin = currentUser().admin
            ? [{ label: 'Administration', icon: 'pi pi-cog', path: '/admin', items: [
                    { label: 'Users', icon: 'pi pi-fw pi-user', routerLink: ['/admin/users'] },
                    { label: 'Roles', icon: 'pi pi-fw pi-shield', routerLink: ['/admin/roles'] },
                    { label: 'Workflows', icon: 'pi pi-fw pi-sitemap', routerLink: ['/admin/workflows'] }
                ] }]
            : [];
        return computed(() => [
            ...workspace,
            ...admin,
            ...modules().map((m) => ({
                label: m.label,
                icon: icon(m.code),
                path: `/${m.code}`,
                items: m.items.map((i) =>
                    i.status === 'available'
                        ? { label: i.label, icon: icon(`${m.code}.${i.code}`), routerLink: [i.route] }
                        : { label: `${i.label} (not in your pack)`, icon: 'pi pi-fw pi-lock', routerLink: ['/my-subscription'], class: 'opacity-60' }
                )
            }))
        ]);
    };
}
