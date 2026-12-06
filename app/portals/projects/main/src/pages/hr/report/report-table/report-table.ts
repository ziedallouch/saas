import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { SelectModule } from 'primeng/select';
import { SelectButtonModule } from 'primeng/selectbutton';
import { TableModule } from 'primeng/table';
import { ToolbarModule } from 'primeng/toolbar';
import { hours } from '../../attendance/attendance-format';
import { DepartmentOption } from '../../department-options';
import { ReportRow } from '../../hr.models';

export type ReportPeriod = 'week' | 'month';

/** One totals row per employee for the period; a name opens the day-by-day detail. */
@Component({
    selector: 'app-report-table',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, SelectModule, SelectButtonModule, TableModule, ToolbarModule],
    templateUrl: './report-table.html'
})
export class ReportTable {
    rows = input.required<ReportRow[]>();
    loading = input(false);
    departments = input.required<DepartmentOption[]>();
    departmentId = model.required<string | null>();
    period = model.required<ReportPeriod>();
    label = input.required<string>();
    shift = output<number>();
    open = output<ReportRow>();

    periods = [{ label: 'Week', value: 'week' }, { label: 'Month', value: 'month' }];
    hours = hours;
}
