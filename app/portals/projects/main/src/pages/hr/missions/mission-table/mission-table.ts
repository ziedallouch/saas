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
import { LeaveView, MissionOrder, MissionStatus, TRANSPORT_LABELS } from '../../hr.models';

const SEVERITY: Record<MissionStatus, 'warn' | 'success' | 'danger' | 'secondary'> = { pending: 'warn', approved: 'success', rejected: 'danger', cancelled: 'secondary' };
const LABEL: Record<MissionStatus, string> = { pending: 'Pending', approved: 'Approved', rejected: 'Refused', cancelled: 'Cancelled' };

/** Toolbar and mission table. Row actions follow the backend's workflow choices / canEdit / canCancel flags. */
@Component({
    selector: 'app-mission-table',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, IconFieldModule, InputIconModule, InputTextModule, SelectButtonModule, TableModule, TagModule, ToolbarModule, WorkflowHistory],
    templateUrl: './mission-table.html'
})
export class MissionTable {
    rows = input.required<MissionOrder[]>();
    loading = input(false);
    views = input.required<{ label: string; value: string }[]>();
    view = model.required<LeaveView>();
    canCreate = input(false);

    create = output<void>();
    decide = output<MissionOrder>();
    edit = output<MissionOrder>();
    cancelMission = output<MissionOrder>();

    expanded: Record<string, boolean> = {};
    cols = [
        { field: 'employeeName', header: 'Employee' }, { field: 'destination', header: 'Destination' }, { field: 'startDate', header: 'From' },
        { field: 'endDate', header: 'To' }, { field: 'transportMode', header: 'Transport' }, { field: 'currency', header: 'Currency' },
        { field: 'costTransport', header: 'Transport cost' }, { field: 'costAccommodation', header: 'Accommodation' }, { field: 'costMeals', header: 'Meals' },
        { field: 'costOther', header: 'Other costs' }, { field: 'purpose', header: 'Purpose' }, { field: 'status', header: 'Status' }
    ];

    /** In progress shows where it waits; returned shows that it needs the requester. */
    stage = (m: MissionOrder) => (m.workflow?.status === 'returned' ? 'Returned' : m.status === 'pending' ? (m.workflow?.level?.name ?? 'Pending') : LABEL[m.status]);
    transport = (m: MissionOrder) => TRANSPORT_LABELS[m.transportMode];
    /** Sum of the estimates, or null when none was given. */
    cost = (m: MissionOrder) => {
        const parts = [m.costTransport, m.costAccommodation, m.costMeals, m.costOther].filter((c): c is number => c !== null);
        return parts.length ? `${parts.reduce((a, b) => a + b, 0).toFixed(2)} ${m.currency}` : null;
    };
    severity = (m: MissionOrder) => (m.workflow?.status === 'returned' ? 'info' : SEVERITY[m.status]);
}
