import { Routes } from '@angular/router';
import { tenantAdmin } from '../admin/admin.routes';

export const WORKFLOW_ROUTES: Routes = [
    { path: 'workflow/inbox', data: { breadcrumb: 'My approvals' }, loadComponent: () => import('./inbox/inbox').then((c) => c.Inbox) },
    { path: 'admin/workflows', canActivate: [tenantAdmin], data: { breadcrumb: 'Workflows' }, loadComponent: () => import('./editor/workflow-list').then((c) => c.WorkflowList) },
    { path: 'admin/workflows/:id', canActivate: [tenantAdmin], data: { breadcrumb: 'Workflow' }, loadComponent: () => import('./editor/workflow-editor').then((c) => c.WorkflowEditor) }
];
