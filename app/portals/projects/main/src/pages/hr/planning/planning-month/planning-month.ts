import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { ToolbarModule } from 'primeng/toolbar';
import { hours } from '../../attendance/attendance-format';
import { PlannedDay, PlanRow } from '../../hr.models';
import { monthLabel, WEEKDAYS } from '../planning-format';
import { PlanningDayCell } from '../planning-day-cell/planning-day-cell';

/** One employee's month as a calendar; days are edited as in the week grid. */
@Component({
    selector: 'app-planning-month',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ButtonModule, ToolbarModule, PlanningDayCell],
    template: `
        <p-toolbar styleClass="mb-4">
            <ng-template #start>
                <p-button icon="pi pi-arrow-left" label="Week" [text]="true" class="mr-2" (onClick)="back.emit()" />
                <span class="font-semibold mr-4">{{ row()?.name }}</span>
                <p-button icon="pi pi-chevron-left" [text]="true" (onClick)="shiftMonth.emit(-1)" ariaLabel="Previous month" />
                <span class="mx-2">{{ label() }}</span>
                <p-button icon="pi pi-chevron-right" [text]="true" (onClick)="shiftMonth.emit(1)" ariaLabel="Next month" />
                <span class="ml-4 text-muted-color">Planned: {{ total() }}</span>
            </ng-template>
            <ng-template #end>
                @if (row()?.canEdit) { <p-button label="Assign pattern" icon="pi pi-calendar" severity="secondary" (onClick)="assign.emit()" /> }
            </ng-template>
        </p-toolbar>
        <div class="grid grid-cols-7 gap-1">
            @for (d of weekdays; track d) { <div class="p-2 font-semibold">{{ d }}</div> }
            @for (b of blanks(); track $index) { <div></div> }
            @for (d of row()?.days ?? []; track d.date) {
                <div>
                    <div class="text-xs text-muted-color px-1">{{ d.date.slice(8) }}</div>
                    <app-planning-day-cell [day]="d" [editable]="editable(d)" (pick)="pickDay.emit($event)" />
                </div>
            }
        </div>
    `
})
export class PlanningMonth {
    row = input<PlanRow | null>(null);
    /** Any date in the month shown. */
    month = input.required<string>();
    shiftMonth = output<number>();
    back = output<void>();
    assign = output<void>();
    pickDay = output<PlannedDay>();

    weekdays = WEEKDAYS;
    label = computed(() => monthLabel(this.month()));
    blanks = computed(() => Array((new Date(`${this.month().slice(0, 7)}-01T00:00:00Z`).getUTCDay() + 6) % 7));
    total = computed(() => hours((this.row()?.days ?? []).reduce((n, d) => n + d.minutes, 0)));
    editable = (d: PlannedDay) => !!this.row() && (d.confirmed ? this.row()!.canOverrideConfirmed : this.row()!.canEdit);
}
