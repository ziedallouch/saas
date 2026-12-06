import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal, viewChild } from '@angular/core';
import { MessageService } from 'primeng/api';
import { MessageModule } from 'primeng/message';
import { ToastModule } from 'primeng/toast';
import { apiMessage } from '@/api/api-message';
import { HrApi } from '../hr-api';
import { Contract, ContractType, Department, Employee, EmployeeRow } from '../hr.models';
import { ContractsDialog } from './contracts-dialog/contracts-dialog';
import { EmployeeDialog } from './employee-dialog/employee-dialog';
import { EmployeeTable } from './employee-table/employee-table';

// Freya's CRUD page for the staff directory. Nobody is deleted: an employee who leaves is marked "left"
// and keeps their records. Contracts open from the row.
@Component({
    selector: 'app-hr-employees',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MessageModule, ToastModule, ContractsDialog, EmployeeDialog, EmployeeTable],
    providers: [MessageService],
    templateUrl: './employees.html'
})
export class Employees implements OnInit {
    private api = inject(HrApi);
    private toast = inject(MessageService);
    private employeeDialog = viewChild.required(EmployeeDialog);
    private contractsDialog = viewChild.required(ContractsDialog);

    employees = signal<Employee[]>([]);
    departments = signal<Department[]>([]);
    rows = computed<EmployeeRow[]>(() => {
        const deps = new Map(this.departments().map((d) => [d.id, d.name]));
        const names = new Map(this.employees().map((e) => [e.id, `${e.firstName} ${e.lastName}`]));
        return this.employees().map((e) => ({
            ...e,
            name: names.get(e.id)!,
            department: deps.get(e.departmentId) ?? '',
            manager: e.managerId ? (names.get(e.managerId) ?? '') : ''
        }));
    });
    /** The employee in the edit dialog; null for a new one. */
    private editing = signal<EmployeeRow | null>(null);
    managerOptions = computed(() => this.rows().filter((r) => r.status === 'active' && r.id !== this.editing()?.id));
    canWrite = computed(() => this.api.can('hr.employee.write'));

    loading = signal(true);
    busy = signal(false);
    error = signal('');

    contractsOf = signal<EmployeeRow | null>(null);
    contracts = signal<Contract[]>([]);
    contractsLoading = signal(false);

    async ngOnInit() {
        await this.load();
    }

    open(e: EmployeeRow | null) {
        this.editing.set(e);
        this.employeeDialog().open(e);
    }

    async save(body: Partial<Employee>) {
        const original = this.editing();
        this.busy.set(true);
        try {
            if (original) {
                // Send only what changed: someone allowed to edit only their own record may not touch
                // department, manager, login or status, even with the same value.
                const changes = Object.fromEntries(Object.entries(body).filter(([k, v]) => (original as never)[k] !== v));
                if (Object.keys(changes).length) await this.api.updateEmployee(original.id, changes);
            } else {
                await this.api.createEmployee(body);
            }
            this.employeeDialog().visible.set(false);
            this.toast.add({ severity: 'success', summary: 'Saved', detail: `${body.firstName} ${body.lastName}`, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    async openContracts(e: EmployeeRow) {
        this.contractsOf.set(e);
        this.contracts.set([]);
        this.contractsDialog().open();
        this.contractsLoading.set(true);
        try {
            this.contracts.set(await this.api.contracts(e.id));
        } catch (err) {
            this.toast.add({ severity: 'error', summary: 'Contracts', detail: apiMessage(err), life: 6000 });
        } finally {
            this.contractsLoading.set(false);
        }
    }

    async addContract(body: { type: ContractType; startDate: string; endDate: string | null }) {
        const e = this.contractsOf();
        if (!e) return;
        this.busy.set(true);
        try {
            await this.api.addContract(e.id, body);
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
