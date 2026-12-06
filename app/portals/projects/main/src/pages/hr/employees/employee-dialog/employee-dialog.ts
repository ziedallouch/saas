import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { Department, Employee, EmployeeRow, EmployeeStatus } from '../../hr.models';

type Form = { id?: string; firstName: string; lastName: string; email: string; jobTitle: string; departmentId: string | null;
    managerId: string | null; hireDate: string; userId: string; status: EmployeeStatus; leftOn: string; timezone: string | null };

const EMPTY: Form = { firstName: '', lastName: '', email: '', jobTitle: '', departmentId: null, managerId: null, hireDate: '', userId: '', status: 'active', leftOn: '', timezone: null };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** New or edit employee. Validates and emits the full body; the page sends it and closes the dialog on success. */
@Component({
    selector: 'app-employee-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule, SelectModule],
    templateUrl: './employee-dialog.html'
})
export class EmployeeDialog {
    private cdr = inject(ChangeDetectorRef);
    departments = input<Department[]>([]);
    /** Active colleagues other than the person being edited; the backend refuses a cycle in the chain (409). */
    managers = input<EmployeeRow[]>([]);
    busy = input(false);
    visible = model(false);
    save = output<Partial<Employee>>();

    /** IANA zones; none chosen means the company default (Attendance settings). */
    zones = Intl.supportedValuesOf('timeZone');
    statuses = [{ label: 'Active', value: 'active' }, { label: 'Left', value: 'left' }];
    submitted = false;
    form: Form = { ...EMPTY };

    uuid = (s: string) => UUID.test(s);

    open(e: EmployeeRow | null) {
        this.form = e
            ? {
                  id: e.id, firstName: e.firstName, lastName: e.lastName, email: e.email, jobTitle: e.jobTitle ?? '', departmentId: e.departmentId,
                  managerId: e.managerId, hireDate: e.hireDate, userId: e.userId ?? '', status: e.status, leftOn: e.leftOn ?? '', timezone: e.timezone
              }
            : { ...EMPTY };
        this.submitted = false;
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit() {
        this.submitted = true;
        const f = this.form;
        const userId = f.userId.trim();
        if (!f.firstName.trim() || !f.lastName.trim() || !f.email.trim() || !f.hireDate || !f.departmentId || (userId && !UUID.test(userId))) return;
        const body: Partial<Employee> = {
            firstName: f.firstName.trim(), lastName: f.lastName.trim(), email: f.email.trim(), jobTitle: f.jobTitle.trim() || null,
            departmentId: f.departmentId, managerId: f.managerId ?? null, hireDate: f.hireDate, userId: userId || null, timezone: f.timezone
        };
        if (f.id) Object.assign(body, { status: f.status, leftOn: f.status === 'left' ? f.leftOn || null : null });
        this.save.emit(body);
    }
}
