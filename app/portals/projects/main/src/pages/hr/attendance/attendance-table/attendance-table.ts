import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { SelectButtonModule } from 'primeng/selectbutton';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { ToolbarModule } from 'primeng/toolbar';
import { TooltipModule } from 'primeng/tooltip';
import { AttendanceView, Punch } from '../../hr.models';
import { AttendanceRow } from '../attendance-format';

/** Toolbar, date range and the entries grouped by work day and employee. Row actions follow the backend's canEdit. */
@Component({
    selector: 'app-attendance-table',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, InputTextModule, SelectButtonModule, TableModule, TagModule, ToolbarModule, TooltipModule],
    templateUrl: './attendance-table.html'
})
export class AttendanceTable {
    rows = input.required<AttendanceRow[]>();
    loading = input(false);
    views = input.required<{ label: string; value: AttendanceView }[]>();
    view = model.required<AttendanceView>();
    from = model.required<string>();
    to = model.required<string>();
    canAdd = input(false);
    canConfigure = input(false);

    add = output<void>();
    configure = output<void>();
    edit = output<AttendanceRow>();
    remove = output<AttendanceRow>();

    /** For the CSV export. */
    cols = [
        { field: 'workDate', header: 'Day' }, { field: 'employeeName', header: 'Employee' }, { field: 'inTime', header: 'In' },
        { field: 'outTime', header: 'Out' }, { field: 'duration', header: 'Worked' }, { field: 'source', header: 'Source' }, { field: 'note', header: 'Note' }
    ];

    /** Where a punch came from, for the tooltip; empty when not shown to the caller. */
    origin(p: Punch | null): string {
        if (!p) return '';
        const at = p.location ? `${p.location.latitude.toFixed(5)}, ${p.location.longitude.toFixed(5)}${p.location.accuracy ? ` (±${Math.round(p.location.accuracy)} m)` : ''}` : 'no location';
        return `${at} · IP ${p.ip ?? 'unknown'}`;
    }

    mapUrl = (p: Punch | null) => (p?.location ? `https://www.openstreetmap.org/?mlat=${p.location.latitude}&mlon=${p.location.longitude}#map=17/${p.location.latitude}/${p.location.longitude}` : null);
}
