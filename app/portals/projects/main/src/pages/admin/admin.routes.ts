import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { authReady, currentUser } from '@/auth/auth';

/** Same signal as the menu (tenant-admin realm role). UI only: the API refuses non-admins on every call. */
export const tenantAdmin: CanActivateFn = async () => {
    const router = inject(Router);
    await authReady();
    return currentUser().admin || router.parseUrl('/accessdenied?reason=admin');
};

export const ADMIN_ROUTES: Routes = [
    { path: 'admin/users', canActivate: [tenantAdmin], data: { breadcrumb: 'Users' }, loadComponent: () => import('./users/users').then((c) => c.Users) },
    { path: 'admin/roles', canActivate: [tenantAdmin], data: { breadcrumb: 'Roles' }, loadComponent: () => import('./roles/roles').then((c) => c.Roles) }
];
