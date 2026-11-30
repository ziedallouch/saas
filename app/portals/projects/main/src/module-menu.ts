import { HttpClient } from '@angular/common/http';
import { computed, inject, signal } from '@angular/core';
import { GATEWAY_URL } from '@/auth/auth';

type Status = 'available' | 'locked';
interface Navigation { modules: { code: string; label: string; status: Status; items: { code: string; label: string; route: string; status: Status }[] }[] }

// The manifests declare no icons; a module item without one here gets a plain dot.
const ICONS: Record<string, string> = { hr: 'pi-users', 'hr.employees': 'pi-users', 'hr.departments': 'pi-sitemap', 'hr.leave': 'pi-calendar' };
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
        return computed(() => [
            ...workspace,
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
