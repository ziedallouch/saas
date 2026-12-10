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
                { path: '', data: { breadcrumb: 'Home' }, loadComponent: () => import('./pages/home/home').then((c) => c.Home) },
                { path: '', loadChildren: () => import('./pages/subscription/subscription.routes').then((m) => m.SUBSCRIPTION_ROUTES) },
                { path: '', loadChildren: () => import('./pages/hr/hr.routes').then((m) => m.HR_ROUTES) },
                { path: '', loadChildren: () => import('./pages/admin/admin.routes').then((m) => m.ADMIN_ROUTES) },
                { path: '', loadChildren: () => import('./pages/workflow/workflow.routes').then((m) => m.WORKFLOW_ROUTES) }
            ]
        }
    ],
    // Module sections (HR, …) come from the manifests' navigation, filtered per user by GET /me/navigation.
    menu: tenantMenu([{ label: 'Workspace', icon: 'pi pi-home', path: '/', items: [
                { label: 'Home', icon: 'pi pi-fw pi-home', routerLink: ['/'] },
                { label: 'My approvals', icon: 'pi pi-fw pi-inbox', routerLink: ['/workflow/inbox'] },
                { label: 'My subscription', icon: 'pi pi-fw pi-id-card', routerLink: ['/my-subscription'] }
            ] }])
});
