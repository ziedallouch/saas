import { bootstrapPortal } from '@/bootstrap';
import { AppLayout } from '@/layout/components/app.layout';
import { Notfound } from '@/pages/notfound';

// Tenant portal and the ERP itself (client erp-tenant-portal): my subscription, users, roles, modules.
bootstrapPortal(
    [
        {
            path: '',
            component: AppLayout,
            children: [{ path: '', data: { breadcrumb: 'Home' }, loadComponent: () => import('./pages/home').then((c) => c.Home) }]
        },
        { path: 'notfound', component: Notfound },
        { path: '**', redirectTo: '/notfound' }
    ],
    [{ label: 'Workspace', icon: 'pi pi-home', path: '/', items: [{ label: 'Home', icon: 'pi pi-fw pi-home', routerLink: ['/'] }] }]
);
