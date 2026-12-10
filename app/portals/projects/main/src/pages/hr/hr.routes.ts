import { Routes } from '@angular/router';

export const HR_ROUTES: Routes = [
    { path: 'hr/employees', data: { breadcrumb: 'Employees' }, loadComponent: () => import('./employees/employees').then((c) => c.Employees) },
    { path: 'hr/leave', data: { breadcrumb: 'Leave' }, loadComponent: () => import('./leave/leave').then((c) => c.Leave) },
    { path: 'hr/missions', data: { breadcrumb: 'Mission orders' }, loadComponent: () => import('./missions/missions').then((c) => c.Missions) },
    { path: 'hr/attendance', data: { breadcrumb: 'Attendance' }, loadComponent: () => import('./attendance/attendance').then((c) => c.Attendance) },
    { path: 'hr/planning', data: { breadcrumb: 'Planning' }, loadComponent: () => import('./planning/planning').then((c) => c.Planning) },
    { path: 'hr/report', data: { breadcrumb: 'Time report' }, loadComponent: () => import('./report/report').then((c) => c.Report) },
    { path: 'hr/departments', data: { breadcrumb: 'Departments' }, loadComponent: () => import('./departments/departments').then((c) => c.Departments) }
];
