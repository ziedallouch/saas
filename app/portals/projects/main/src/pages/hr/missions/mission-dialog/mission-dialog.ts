import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { TextareaModule } from 'primeng/textarea';
import { MissionOrder } from '../../hr.models';

/** id is set when editing a returned mission to resubmit it. */
export interface MissionForm { id?: string; employeeId: string | null; destination: string; purpose: string; startDate: string; endDate: string }

/** Validates the mission order and emits it; the page sends it and closes the dialog on success. */
@Component({
    selector: 'app-mission-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule, SelectModule, TextareaModule],
    templateUrl: './mission-dialog.html'
})
export class MissionDialog {
    private cdr = inject(ChangeDetectorRef);
    /** Employees the caller may file for; empty when they can only file their own. */
    others = input<{ id: string; name: string }[]>([]);
    busy = input(false);
    visible = model(false);
    save = output<MissionForm>();

    submitted = false;
    editing = false;
    form: MissionForm = { employeeId: null, destination: '', purpose: '', startDate: '', endDate: '' };

    open(employeeId: string | null) {
        this.show(false, { employeeId, destination: '', purpose: '', startDate: '', endDate: '' });
    }

    /** Edit & resubmit: prefilled, no employee picker (the mission keeps its employee). */
    openEdit(m: MissionOrder) {
        this.show(true, { id: m.id, employeeId: m.employeeId, destination: m.destination, purpose: m.purpose, startDate: m.startDate, endDate: m.endDate });
    }

    submit() {
        this.submitted = true;
        const f = this.form;
        if (!f.destination.trim() || !f.purpose.trim() || !f.startDate || !f.endDate || f.endDate < f.startDate || (!this.editing && this.others().length && !f.employeeId)) return;
        this.save.emit({ ...f, destination: f.destination.trim(), purpose: f.purpose.trim() });
    }

    private show(editing: boolean, form: MissionForm) {
        this.editing = editing;
        this.form = form;
        this.submitted = false;
        this.visible.set(true);
        this.cdr.markForCheck();
    }
}
