import { bootstrapPortal } from '@/bootstrap';
import { AppLayout } from '@/layout/components/app.layout';
import { tenantMenu } from './module-menu';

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
                { path: 'hr/leave', data: { breadcrumb: 'Leave' }, loadComponent: () => import('./pages/hr/leave').then((c) => c.Leave) },
                { path: 'hr/departments', data: { breadcrumb: 'Departments' }, loadComponent: () => import('./pages/hr/departments').then((c) => c.Departments) },
                { path: 'admin/users', data: { breadcrumb: 'Users' }, loadComponent: () => import('./pages/admin/users').then((c) => c.Users) },
                { path: 'admin/roles', data: { breadcrumb: 'Roles' }, loadComponent: () => import('./pages/admin/roles').then((c) => c.Roles) }
            ]
        }
    ],
    // Module sections (HR, …) come from the manifests' navigation, filtered per user by GET /me/navigation.
    menu: tenantMenu([{ label: 'Workspace', icon: 'pi pi-home', path: '/', items: [
                { label: 'Home', icon: 'pi pi-fw pi-home', routerLink: ['/'] },
                { label: 'My subscription', icon: 'pi pi-fw pi-id-card', routerLink: ['/my-subscription'] }
            ] }])
});
