import { Routes } from '@angular/router';

export const ADMIN_ROUTES: Routes = [
    { path: 'admin/users', data: { breadcrumb: 'Users' }, loadComponent: () => import('./users/users').then((c) => c.Users) },
    { path: 'admin/roles', data: { breadcrumb: 'Roles' }, loadComponent: () => import('./roles/roles').then((c) => c.Roles) }
];
