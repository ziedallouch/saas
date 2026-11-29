import { bootstrapPortal } from '@/bootstrap';
import { AppLayout } from '@/layout/components/app.layout';

// Staff portal (client erp-admin-portal): tenants, packs, pricing, subscriptions.
bootstrapPortal({
    clientId: 'erp-admin-portal',
    kind: 'platform',
    routes: [
        {
            path: '',
            component: AppLayout,
            children: [
                { path: '', data: { breadcrumb: 'Home' }, loadComponent: () => import('./pages/home').then((c) => c.Home) },
                { path: 'new-tenant', data: { breadcrumb: 'New tenant' }, loadComponent: () => import('./pages/new-tenant').then((c) => c.NewTenant) },
                { path: 'tenant-subscription', data: { breadcrumb: 'Tenant subscription' }, loadComponent: () => import('./pages/tenant-subscription').then((c) => c.TenantSubscription) }
            ]
        }
    ],
    menu: [
        {
            label: 'Subscription',
            icon: 'pi pi-home',
            path: '/',
            items: [
                { label: 'Home', icon: 'pi pi-fw pi-home', routerLink: ['/'] },
                { label: 'New tenant', icon: 'pi pi-fw pi-plus', routerLink: ['/new-tenant'] },
                { label: 'Tenant subscription', icon: 'pi pi-fw pi-id-card', routerLink: ['/tenant-subscription'] }
            ]
        }
    ]
});
