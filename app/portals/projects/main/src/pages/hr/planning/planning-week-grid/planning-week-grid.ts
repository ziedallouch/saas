import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { SelectModule } from 'primeng/select';
import { ToolbarModule } from 'primeng/toolbar';
import { hours } from '../../attendance/attendance-format';
import { PlannedDay, PlanRow } from '../../hr.models';
import { addDays, dayLabel } from '../planning-format';
import { PlanningDayCell } from '../planning-day-cell/planning-day-cell';

/** One department's week: employees in rows, Monday to Sunday in columns, confirm / reopen for the whole week. */
@Component({
    selector: 'app-planning-week-grid',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, SelectModule, ToolbarModule, PlanningDayCell],
    templateUrl: './planning-week-grid.html'
})
export class PlanningWeekGrid {
    rows = input.required<PlanRow[]>();
    loading = input(false);
    busy = input(false);
    departments = input.required<{ id: string; path: string }[]>();
    departmentId = model.required<string | null>();
    weekStart = input.required<string>();
    canManagePatterns = input(false);

    shiftWeek = output<number>();
    week = output<'confirm' | 'reopen'>();
    pickDay = output<{ row: PlanRow; day: PlannedDay }>();
    openEmployee = output<PlanRow>();
    managePatterns = output<void>();
    manageHolidays = output<void>();
    /** Assign a pattern to several of the rows the caller may edit. */
    assign = output<void>();

    days = computed(() => [0, 1, 2, 3, 4, 5, 6].map((i) => dayLabel(addDays(this.weekStart(), i))));
    canConfirm = computed(() => this.rows().some((r) => r.canConfirm && !r.days[0]?.confirmed));
    canAssign = computed(() => this.rows().some((r) => r.canEdit));
    canReopen =computed(() => this.rows().some((r) => r.canConfirm && r.days[0]?.confirmed));

    total = (r: PlanRow) => hours(r.days.reduce((n, d) => n + d.minutes, 0));
    /** Unconfirmed days for who may edit; confirmed days only for the department manager. */
    editable = (r: PlanRow, d: PlannedDay) => (d.confirmed ? r.canOverrideConfirmed : r.canEdit);
}
