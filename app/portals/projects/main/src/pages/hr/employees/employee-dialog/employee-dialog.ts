import { ChangeDetectionStrategy, ChangeDetectorRef, Component, computed, inject, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { HrApi } from '../../hr-api';
import { Department, Employee, EmployeeRow, EmployeeStatus } from '../../hr.models';

type Form = { id?: string; firstName: string; lastName: string; email: string; jobTitle: string; departmentId: string | null;
    managerId: string | null; hireDate: string; userId: string | null; status: EmployeeStatus; leftOn: string; timezone: string | null };

const EMPTY: Form = { firstName: '', lastName: '', email: '', jobTitle: '', departmentId: null, managerId: null, hireDate: '', userId: null, status: 'active', leftOn: '', timezone: null };

/** New or edit employee. Validates and emits the full body; the page sends it and closes the dialog on success. */
@Component({
    selector: 'app-employee-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule, SelectModule],
    templateUrl: './employee-dialog.html'
})
export class EmployeeDialog {
    private cdr = inject(ChangeDetectorRef);
    private api = inject(HrApi);
    departments = input<Department[]>([]);
    /** Active colleagues other than the person being edited; the backend refuses a cycle in the chain (409). */
    managers = input<EmployeeRow[]>([]);
    busy = input(false);
    visible = model(false);
    save = output<Partial<Employee>>();

    /** IANA zones; none chosen means the company default (Attendance settings). */
    zones = Intl.supportedValuesOf('timeZone');
    statuses = [{ label: 'Active', value: 'active' }, { label: 'Left', value: 'left' }];
    /** Every employee the caller can see, to show which logins are already taken. */
    employees = input<EmployeeRow[]>([]);
    /** The tenant's sign-in accounts; loaded once, empty when the call is refused (the field then stays unchanged). */
    private allLogins = signal<{ id: string; label: string }[]>([]);
    private loginsLoaded = false;
    private editingId = signal<string | undefined>(undefined);
    /** A login linked to another employee is shown but disabled; the backend refuses it anyway (409). */
    logins = computed(() => {
        const owner = new Map(this.employees().filter((e) => e.userId && e.id !== this.editingId()).map((e) => [e.userId!, e.name]));
        return this.allLogins().map((l) => (owner.has(l.id) ? { ...l, label: `${l.label} · linked to ${owner.get(l.id)}`, disabled: true } : { ...l, disabled: false }));
    });
    submitted = false;
    form: Form = { ...EMPTY };

    open(e: EmployeeRow | null) {
        this.form = e
            ? {
                  id: e.id, firstName: e.firstName, lastName: e.lastName, email: e.email, jobTitle: e.jobTitle ?? '', departmentId: e.departmentId,
                  managerId: e.managerId, hireDate: e.hireDate, userId: e.userId, status: e.status, leftOn: e.leftOn ?? '', timezone: e.timezone
              }
            : { ...EMPTY };
        this.editingId.set(e?.id);
        this.submitted = false;
        this.visible.set(true);
        this.cdr.markForCheck();
        if (!this.loginsLoaded) {
            this.loginsLoaded = true;
            this.api.logins().then(
                (ls) => this.allLogins.set(ls.map((l) => ({ id: l.id, label: `${l.firstName} ${l.lastName} · ${l.email}${l.status === 'disabled' ? ' (disabled)' : ''}` }))),
                () => (this.loginsLoaded = false)
            );
        }
    }

    submit() {
        this.submitted = true;
        const f = this.form;
        if (!f.firstName.trim() || !f.lastName.trim() || !f.email.trim() || !f.hireDate || !f.departmentId) return;
        const body: Partial<Employee> = {
            firstName: f.firstName.trim(), lastName: f.lastName.trim(), email: f.email.trim(), jobTitle: f.jobTitle.trim() || null,
            departmentId: f.departmentId, managerId: f.managerId ?? null, hireDate: f.hireDate, userId: f.userId ?? null, timezone: f.timezone
        };
        if (f.id) Object.assign(body, { status: f.status, leftOn: f.status === 'left' ? f.leftOn || null : null });
        this.save.emit(body);
    }
}
