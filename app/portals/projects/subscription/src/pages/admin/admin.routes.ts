import { Routes } from '@angular/router';

export const ADMIN_ROUTES: Routes = [
    { path: 'tenants', data: { breadcrumb: 'Tenants' }, loadComponent: () => import('./tenants/tenants').then((c) => c.Tenants) },
    { path: 'tenants/:id', data: { breadcrumb: 'Tenant' }, loadComponent: () => import('./tenant-subscription/tenant-subscription').then((c) => c.TenantSubscription) },
    { path: 'new-tenant', data: { breadcrumb: 'New tenant' }, loadComponent: () => import('./new-tenant/new-tenant').then((c) => c.NewTenant) },
    { path: 'packs', data: { breadcrumb: 'Packs' }, loadComponent: () => import('./packs/packs').then((c) => c.Packs) },
    { path: 'staff', data: { breadcrumb: 'Staff' }, loadComponent: () => import('./staff/staff').then((c) => c.Staff) }
];
