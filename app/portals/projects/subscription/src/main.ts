import { bootstrapPortal } from '@/bootstrap';
import { AppLayout } from '@/layout/components/app.layout';
import { Notfound } from '@/pages/notfound';

// Staff portal (client erp-admin-portal): tenants, packs, pricing, subscriptions.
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
    [{ label: 'Subscription', icon: 'pi pi-home', path: '/', items: [{ label: 'Home', icon: 'pi pi-fw pi-home', routerLink: ['/'] }] }]
);
