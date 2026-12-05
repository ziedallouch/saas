import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { TextareaModule } from 'primeng/textarea';
import { LeaveType } from '../../hr.models';

export interface LeaveRequestForm { employeeId: string | null; leaveTypeId: string | null; startDate: string; endDate: string; reason: string }

/** Monday–Friday between two ISO dates, inclusive; the backend computes the same and is the one that counts. */
function workingDays(start: string, end: string): number {
    if (!start || !end || end < start) return 0;
    let n = 0;
    for (let d = new Date(start + 'T00:00:00Z'); d <= new Date(end + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
        if (d.getUTCDay() % 6 !== 0) n++;
    }
    return n;
}

/** Validates the request and emits it; the page sends it and closes the dialog on success. */
@Component({
    selector: 'app-leave-request-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule, SelectModule, TextareaModule],
    templateUrl: './leave-request-dialog.html'
})
export class LeaveRequestDialog {
    private cdr = inject(ChangeDetectorRef);
    /** Employees the caller may file for; empty when they can only file their own. */
    others = input<{ id: string; name: string }[]>([]);
    types = input<LeaveType[]>([]);
    busy = input(false);
    visible = model(false);
    save = output<LeaveRequestForm>();

    submitted = false;
    form: LeaveRequestForm = { employeeId: null, leaveTypeId: null, startDate: '', endDate: '', reason: '' };
    days = () => workingDays(this.form.startDate, this.form.endDate);

    open(employeeId: string | null) {
        this.form = { employeeId, leaveTypeId: null, startDate: '', endDate: '', reason: '' };
        this.submitted = false;
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit() {
        this.submitted = true;
        const f = this.form;
        if (!f.leaveTypeId || !f.startDate || !f.endDate || f.endDate < f.startDate || (this.others().length && !f.employeeId)) return;
        this.save.emit({ ...f });
    }
}
