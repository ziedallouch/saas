import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { ToastModule } from 'primeng/toast';
import { ToolbarModule } from 'primeng/toolbar';
import { apiMessage, HrApi } from '../hr-api';
import { Contract, CONTRACT_TYPES, ContractType, Department, Employee, EmployeeStatus } from '../hr.models';

interface Row extends Employee { name: string; department: string; manager: string }
type Form = { id?: string; firstName: string; lastName: string; email: string; jobTitle: string; departmentId: string | null;
    managerId: string | null; hireDate: string; userId: string; status: EmployeeStatus; leftOn: string };

const EMPTY: Form = { firstName: '', lastName: '', email: '', jobTitle: '', departmentId: null, managerId: null, hireDate: '', userId: '', status: 'active', leftOn: '' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Freya's CRUD page for the staff directory. Nobody is deleted: an employee who leaves is marked "left"
// and keeps their records. Contracts open from the row.
@Component({
    selector: 'app-hr-employees',
    imports: [FormsModule, ButtonModule, DialogModule, IconFieldModule, InputIconModule, InputTextModule, MessageModule, SelectModule, TableModule, TagModule, ToastModule, ToolbarModule],
    providers: [MessageService],
    templateUrl: './employees.html'
})
export class Employees implements OnInit {
    private api = inject(HrApi);
    private toast = inject(MessageService);

    employees = signal<Employee[]>([]);
    departments = signal<Department[]>([]);
    rows = computed<Row[]>(() => {
        const deps = new Map(this.departments().map((d) => [d.id, d.name]));
        const names = new Map(this.employees().map((e) => [e.id, `${e.firstName} ${e.lastName}`]));
        return this.employees().map((e) => ({
            ...e,
            name: names.get(e.id)!,
            department: deps.get(e.departmentId) ?? '',
            manager: e.managerId ? (names.get(e.managerId) ?? '') : ''
        }));
    });
    /** Active colleagues other than the person being edited; the backend refuses a cycle in the chain (409). */
    managerOptions = computed(() => this.rows().filter((r) => r.status === 'active' && r.id !== this.formId()));
    canWrite = computed(() => this.api.can('hr.employee.write'));

    cols = [
        { field: 'name', header: 'Name' }, { field: 'email', header: 'Email' }, { field: 'jobTitle', header: 'Job title' },
        { field: 'department', header: 'Department' }, { field: 'manager', header: 'Manager' }, { field: 'hireDate', header: 'Hired' },
        { field: 'status', header: 'Status' }
    ];
    statuses = [{ label: 'Active', value: 'active' }, { label: 'Left', value: 'left' }];
    contractTypes = CONTRACT_TYPES;

    loading = signal(true);
    busy = signal(false);
    error = signal('');
    dialog = false;
    submitted = false;
    form: Form = { ...EMPTY };
    private formId = signal<string | undefined>(undefined);
    private original?: Employee;

    contractsDialog = false;
    contractsOf = signal<Row | null>(null);
    contracts = signal<Contract[]>([]);
    contractsLoading = signal(false);
    contract: { type: ContractType; startDate: string; endDate: string } = { type: 'permanent', startDate: '', endDate: '' };

    uuid = (s: string) => UUID.test(s);
    typeLabel = (t: ContractType) => CONTRACT_TYPES.find((c) => c.value === t)?.label ?? t;

    async ngOnInit() {
        await this.load();
    }

    openNew() {
        this.original = undefined;
        this.form = { ...EMPTY };
        this.formId.set(undefined);
        this.submitted = false;
        this.dialog = true;
    }

    edit(e: Row) {
        this.original = e;
        this.form = {
            id: e.id, firstName: e.firstName, lastName: e.lastName, email: e.email, jobTitle: e.jobTitle ?? '', departmentId: e.departmentId,
            managerId: e.managerId, hireDate: e.hireDate, userId: e.userId ?? '', status: e.status, leftOn: e.leftOn ?? ''
        };
        this.formId.set(e.id);
        this.submitted = false;
        this.dialog = true;
    }

    async save() {
        this.submitted = true;
        const f = this.form;
        const userId = f.userId.trim();
        if (!f.firstName.trim() || !f.lastName.trim() || !f.email.trim() || !f.hireDate || !f.departmentId || (userId && !UUID.test(userId))) return;
        const body: Partial<Employee> = {
            firstName: f.firstName.trim(), lastName: f.lastName.trim(), email: f.email.trim(), jobTitle: f.jobTitle.trim() || null,
            departmentId: f.departmentId, managerId: f.managerId ?? null, hireDate: f.hireDate, userId: userId || null
        };
        if (f.id) Object.assign(body, { status: f.status, leftOn: f.status === 'left' ? f.leftOn || null : null });
        this.busy.set(true);
        try {
            if (f.id) {
                // Send only what changed: someone allowed to edit only their own record may not touch
                // department, manager, login or status, even with the same value.
                const changes = Object.fromEntries(Object.entries(body).filter(([k, v]) => (this.original as never)[k] !== v));
                if (Object.keys(changes).length) await this.api.updateEmployee(f.id, changes);
            } else {
                await this.api.createEmployee(body);
            }
            this.dialog = false;
            this.toast.add({ severity: 'success', summary: 'Saved', detail: `${body.firstName} ${body.lastName}`, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    async openContracts(e: Row) {
        this.contractsOf.set(e);
        this.contract = { type: 'permanent', startDate: '', endDate: '' };
        this.contracts.set([]);
        this.contractsDialog = true;
        this.contractsLoading.set(true);
        try {
            this.contracts.set(await this.api.contracts(e.id));
        } catch (err) {
            this.toast.add({ severity: 'error', summary: 'Contracts', detail: apiMessage(err), life: 6000 });
        } finally {
            this.contractsLoading.set(false);
        }
    }

    async addContract() {
        const e = this.contractsOf();
        if (!e) return;
        this.busy.set(true);
        try {
            await this.api.addContract(e.id, { type: this.contract.type, startDate: this.contract.startDate, endDate: this.contract.endDate || null });
            this.toast.add({ severity: 'success', summary: 'Contract added', detail: e.name, life: 3000 });
            await this.openContracts(e);
        } catch (err) {
            this.toast.add({ severity: 'error', summary: 'Not added', detail: apiMessage(err), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    private async load() {
        this.loading.set(true);
        this.error.set('');
        try {
            await this.api.ready;
            const [employees, departments] = await Promise.all([
                this.api.employees(),
                // Department names are a convenience: without hr.department.read the column stays empty.
                this.api.can('hr.department.read') ? this.api.departments() : Promise.resolve([])
            ]);
            this.employees.set(employees);
            this.departments.set(departments);
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }
}
