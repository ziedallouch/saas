import { bootstrapPortal } from '@/bootstrap';
import { AppLayout } from '@/layout/components/app.layout';

// Tenant portal and the ERP itself (client erp-tenant-portal): my subscription, users, roles, modules.
bootstrapPortal({
    clientId: 'erp-tenant-portal',
    kind: 'tenant',
    routes: [
        {
            path: '',
            component: AppLayout,
            children: [
                { path: '', data: { breadcrumb: 'Home' }, loadComponent: () => import('./pages/home').then((c) => c.Home) },
                { path: 'my-subscription', data: { breadcrumb: 'My subscription' }, loadComponent: () => import('./pages/my-subscription').then((c) => c.MySubscription) }
            ]
        }
    ],
    menu: [{ label: 'Workspace', icon: 'pi pi-home', path: '/', items: [
                { label: 'Home', icon: 'pi pi-fw pi-home', routerLink: ['/'] },
                { label: 'My subscription', icon: 'pi pi-fw pi-id-card', routerLink: ['/my-subscription'] }
            ] }]
});
