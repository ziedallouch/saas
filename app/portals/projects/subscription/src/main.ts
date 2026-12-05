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
                { path: '', data: { breadcrumb: 'Home' }, loadComponent: () => import('./pages/home/home').then((c) => c.Home) },
                { path: '', loadChildren: () => import('./pages/admin/admin.routes').then((m) => m.ADMIN_ROUTES) }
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
                { label: 'Tenants', icon: 'pi pi-fw pi-building', routerLink: ['/tenants'] },
                { label: 'New tenant', icon: 'pi pi-fw pi-plus', routerLink: ['/new-tenant'] },
                { label: 'Packs', icon: 'pi pi-fw pi-box', routerLink: ['/packs'] },
                { label: 'Staff', icon: 'pi pi-fw pi-users', routerLink: ['/staff'] }
            ]
        }
    ]
});
