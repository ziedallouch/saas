import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputTextModule } from 'primeng/inputtext';
import { SelectButtonModule } from 'primeng/selectbutton';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { ToolbarModule } from 'primeng/toolbar';
import { WorkflowHistory } from '../../../workflow/workflow-history/workflow-history';
import { LeaveRequest, LeaveStatus, LeaveView } from '../../hr.models';

const SEVERITY: Record<LeaveStatus, 'warn' | 'success' | 'danger' | 'secondary'> = { pending: 'warn', approved: 'success', rejected: 'danger', cancelled: 'secondary' };
const LABEL: Record<LeaveStatus, string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };

/** Toolbar and request table. Row actions follow the backend's workflow choices / canEdit / canCancel flags. */
@Component({
    selector: 'app-leave-request-table',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, IconFieldModule, InputIconModule, InputTextModule, SelectButtonModule, TableModule, TagModule, ToolbarModule, WorkflowHistory],
    templateUrl: './leave-request-table.html'
})
export class LeaveRequestTable {
    rows = input.required<LeaveRequest[]>();
    loading = input(false);
    views = input.required<{ label: string; value: string }[]>();
    view = model.required<LeaveView>();
    canRequest = input(false);
    canManageTypes = input(false);

    newRequest = output<void>();
    manageTypes = output<void>();
    decide = output<LeaveRequest>();
    edit = output<LeaveRequest>();
    cancelRequest = output<LeaveRequest>();

    expanded: Record<string, boolean> = {};

    cols = [
        { field: 'employeeName', header: 'Employee' }, { field: 'leaveTypeName', header: 'Type' }, { field: 'startDate', header: 'From' },
        { field: 'endDate', header: 'To' }, { field: 'days', header: 'Days' }, { field: 'reason', header: 'Reason' }, { field: 'status', header: 'Status' }
    ];

    /** In progress shows where it waits; returned shows that it needs the requester. */
    stage = (r: LeaveRequest) => (r.workflow?.status === 'returned' ? 'Returned' : r.status === 'pending' ? (r.workflow?.level?.name ?? 'Pending') : this.label(r.status));
    label = (s: LeaveStatus) => LABEL[s];
    severity = (s: LeaveStatus) => SEVERITY[s];
}
