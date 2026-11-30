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
                { path: 'my-subscription', data: { breadcrumb: 'My subscription' }, loadComponent: () => import('./pages/my-subscription').then((c) => c.MySubscription) },
                { path: 'hr/employees', data: { breadcrumb: 'Employees' }, loadComponent: () => import('./pages/hr/employees').then((c) => c.Employees) },
                { path: 'hr/departments', data: { breadcrumb: 'Departments' }, loadComponent: () => import('./pages/hr/departments').then((c) => c.Departments) }
            ]
        }
    ],
    menu: [{ label: 'Workspace', icon: 'pi pi-home', path: '/', items: [
                { label: 'Home', icon: 'pi pi-fw pi-home', routerLink: ['/'] },
                { label: 'My subscription', icon: 'pi pi-fw pi-id-card', routerLink: ['/my-subscription'] }
            ] },
           // shortcut: a static menu; the manifest's navigation (locked when not entitled, hidden without the permission) is not read yet.
           { label: 'Human resources', icon: 'pi pi-users', path: '/hr', items: [
                { label: 'Employees', icon: 'pi pi-fw pi-users', routerLink: ['/hr/employees'] },
                { label: 'Departments', icon: 'pi pi-fw pi-sitemap', routerLink: ['/hr/departments'] }
            ] }]
});
