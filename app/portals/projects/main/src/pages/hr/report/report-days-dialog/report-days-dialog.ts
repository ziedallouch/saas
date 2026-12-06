import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { DialogModule } from 'primeng/dialog';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { hours } from '../../attendance/attendance-format';
import { ReportRow, ReportStatus } from '../../hr.models';
import { dayLabel, formatRanges } from '../../planning/planning-format';

const SEVERITY: Record<ReportStatus, 'success' | 'info' | 'warn' | 'danger' | 'secondary'> = {
    present: 'success', holiday: 'info', leave: 'info', absent: 'danger', upcoming: 'secondary', off: 'secondary'
};

/** One employee's period day by day, then per week. */
@Component({
    selector: 'app-report-days-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DialogModule, TableModule, TagModule],
    template: `
        <p-dialog [(visible)]="visible" [style]="{ width: '900px' }" [breakpoints]="{ '960px': '95vw' }" [modal]="true" [header]="row()?.name ?? ''">
            <ng-template #content>
                @if (row(); as r) {
                    <p-table [value]="r.days" [tableStyle]="{ 'min-width': '50rem' }" styleClass="mb-4">
                        <ng-template #header>
                            <tr><th>Day</th><th>Status</th><th>Planned</th><th class="text-right">Worked</th><th class="text-right">Overtime</th><th class="text-right">Late</th><th class="text-right">Left early</th></tr>
                        </ng-template>
                        <ng-template #body let-d>
                            <tr>
                                <td>{{ label(d.date) }}</td>
                                <td>
                                    <p-tag [value]="d.holiday ?? d.status" [severity]="tone(d.status)" />
                                    @if (d.open) { <span class="ml-2 text-muted-color text-sm">clocked in</span> }
                                </td>
                                <td>{{ d.planned ? ranges(d.ranges) + ' (' + hours(d.planned) + ')' : '—' }}</td>
                                <td class="text-right">{{ d.worked ? hours(d.worked) : '—' }}</td>
                                <td class="text-right">{{ d.overtime ? hours(d.overtime) : '' }}</td>
                                <td class="text-right text-orange-600">{{ d.late ? hours(d.late) : '' }}</td>
                                <td class="text-right text-orange-600">{{ d.early ? hours(d.early) : '' }}</td>
                            </tr>
                        </ng-template>
                    </p-table>
                    <p-table [value]="r.weeks">
                        <ng-template #header>
                            <tr><th>Week of</th><th class="text-right">Planned</th><th class="text-right">Worked</th><th class="text-right">Overtime</th></tr>
                        </ng-template>
                        <ng-template #body let-w>
                            <tr>
                                <td>{{ label(w.weekStart) }}</td>
                                <td class="text-right">{{ hours(w.planned) }}</td>
                                <td class="text-right">{{ hours(w.worked) }}</td>
                                <td class="text-right font-semibold">{{ hours(w.overtime) }}</td>
                            </tr>
                        </ng-template>
                    </p-table>
                    <small class="text-muted-color">A week cut by the period counts only its days inside it.</small>
                }
            </ng-template>
        </p-dialog>
    `
})
export class ReportDaysDialog {
    row = input<ReportRow | null>(null);
    visible = model(false);

    tone = (s: ReportStatus) => SEVERITY[s];
    hours = hours;
    label = dayLabel;
    ranges = formatRanges;
}
