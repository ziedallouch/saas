import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { MultiSelectModule } from 'primeng/multiselect';
import { SelectModule } from 'primeng/select';
import { PatternAssignment, WorkPattern } from '../../hr.models';
import { addDays } from '../planning-format';

export interface AssignForm { employeeIds: string[]; patternId: string | null; startDate: string; endDate: string | null }

/**
 * A pattern from a date, optionally only until an end date. For one employee it shows their history; with `people`
 * it assigns to the chosen ones of them. Confirmed weeks keep what they had.
 */
@Component({
    selector: 'app-planning-assign-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule, MultiSelectModule, SelectModule],
    templateUrl: './planning-assign-dialog.html'
})
export class PlanningAssignDialog {
    private cdr = inject(ChangeDetectorRef);
    patterns = input<WorkPattern[]>([]);
    assignments = input<PatternAssignment[]>([]);
    /** Group mode: the employees to choose from. Empty for one employee. */
    people = input<{ id: string; name: string }[]>([]);
    busy = input(false);
    visible = model(false);
    save = output<AssignForm>();
    remove = output<PatternAssignment>();

    name = '';
    employeeIds: string[] = [];
    patternId: string | null = null;
    startDate = '';
    endDate = '';

    dayBefore = (d: string) => addDays(d, -1);
    valid = () => !!this.startDate && !(this.endDate && this.endDate < this.startDate) && (!this.people().length || this.employeeIds.length > 0);

    /** `employeeIds` preselected; in group mode the caller passes `people` too. */
    open(name: string, startDate: string, employeeIds: string[]) {
        this.name = name;
        this.employeeIds = employeeIds;
        this.patternId = null;
        this.startDate = startDate;
        this.endDate = '';
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit() {
        if (!this.valid()) return;
        this.save.emit({ employeeIds: this.employeeIds, patternId: this.patternId ?? null, startDate: this.startDate, endDate: this.endDate || null });
    }
}
