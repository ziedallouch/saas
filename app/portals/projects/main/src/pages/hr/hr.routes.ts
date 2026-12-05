import { Routes } from '@angular/router';

export const HR_ROUTES: Routes = [
    { path: 'hr/employees', data: { breadcrumb: 'Employees' }, loadComponent: () => import('./employees/employees').then((c) => c.Employees) },
    { path: 'hr/leave', data: { breadcrumb: 'Leave' }, loadComponent: () => import('./leave/leave').then((c) => c.Leave) },
    { path: 'hr/departments', data: { breadcrumb: 'Departments' }, loadComponent: () => import('./departments/departments').then((c) => c.Departments) }
];
