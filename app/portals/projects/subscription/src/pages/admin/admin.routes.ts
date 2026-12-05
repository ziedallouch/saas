import { Routes } from '@angular/router';

export const ADMIN_ROUTES: Routes = [
    { path: 'new-tenant', data: { breadcrumb: 'New tenant' }, loadComponent: () => import('./new-tenant/new-tenant').then((c) => c.NewTenant) },
    { path: 'tenant-subscription', data: { breadcrumb: 'Tenant subscription' }, loadComponent: () => import('./tenant-subscription/tenant-subscription').then((c) => c.TenantSubscription) },
    { path: 'packs', data: { breadcrumb: 'Packs' }, loadComponent: () => import('./packs/packs').then((c) => c.Packs) }
];
