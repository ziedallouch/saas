import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { TextareaModule } from 'primeng/textarea';
import { MISSION_CURRENCIES, MissionFields, MissionOrder, TRANSPORT_LABELS, TransportMode } from '../../hr.models';

/** id is set when editing a returned mission to resubmit it. transportMode is null until chosen. */
export type MissionForm = Omit<MissionFields, 'transportMode'> & { id?: string; employeeId: string | null; transportMode: TransportMode | null };

const COSTS = [
    { key: 'costTransport', label: 'Transport' }, { key: 'costAccommodation', label: 'Accommodation' },
    { key: 'costMeals', label: 'Meals' }, { key: 'costOther', label: 'Other' }
] as const;
const empty = (employeeId: string | null): MissionForm => ({
    employeeId, destination: '', purpose: '', startDate: '', endDate: '', transportMode: null, currency: 'TND',
    costTransport: null, costAccommodation: null, costMeals: null, costOther: null
});

/** Validates the mission order and emits it; the page sends it and closes the dialog on success. */
@Component({
    selector: 'app-mission-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputNumberModule, InputTextModule, SelectModule, TextareaModule],
    templateUrl: './mission-dialog.html'
})
export class MissionDialog {
    private cdr = inject(ChangeDetectorRef);
    /** Employees the caller may file for; empty when they can only file their own. */
    others = input<{ id: string; name: string }[]>([]);
    busy = input(false);
    visible = model(false);
    save = output<MissionForm>();

    readonly costs = COSTS;
    readonly currencies = MISSION_CURRENCIES;
    readonly modes = Object.entries(TRANSPORT_LABELS).map(([value, label]) => ({ value, label }));
    submitted = false;
    editing = false;
    form: MissionForm = empty(null);

    total = () => COSTS.reduce((t, c) => t + (this.form[c.key] ?? 0), 0);

    open(employeeId: string | null) {
        this.show(false, empty(employeeId));
    }

    /** Edit & resubmit: prefilled, no employee picker (the mission keeps its employee). */
    openEdit(m: MissionOrder) {
        const { id, employeeId, destination, purpose, startDate, endDate, transportMode, currency, costTransport, costAccommodation, costMeals, costOther } = m;
        this.show(true, { id, employeeId, destination, purpose, startDate, endDate, transportMode, currency, costTransport, costAccommodation, costMeals, costOther });
    }

    submit() {
        this.submitted = true;
        const f = this.form;
        if (!f.destination.trim() || !f.purpose.trim() || !f.startDate || !f.endDate || f.endDate < f.startDate || !f.transportMode
            || (!this.editing && this.others().length && !f.employeeId)) return;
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
