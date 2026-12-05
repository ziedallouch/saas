import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { TableModule } from 'primeng/table';
import { LeaveType } from '../../hr.models';

export interface LeaveTypeForm { id: string | null; name: string; paid: boolean; annualDays: number | null }

/** Lists the leave types and edits one at a time; the page saves and calls reset() on success. */
@Component({
    selector: 'app-leave-types-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, CheckboxModule, DialogModule, InputNumberModule, InputTextModule, TableModule],
    templateUrl: './leave-types-dialog.html'
})
export class LeaveTypesDialog {
    private cdr = inject(ChangeDetectorRef);
    types = input<LeaveType[]>([]);
    busy = input(false);
    visible = model(false);
    save = output<LeaveTypeForm>();

    typeForm: LeaveTypeForm = { id: null, name: '', paid: true, annualDays: null };

    open() {
        this.visible.set(true);
    }

    edit(t: LeaveType) {
        this.typeForm = { id: t.id, name: t.name, paid: t.paid, annualDays: t.annualDays };
    }

    reset() {
        this.typeForm = { id: null, name: '', paid: true, annualDays: null };
        this.cdr.markForCheck();
    }

    submit() {
        this.save.emit({ ...this.typeForm });
    }
}
