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
import { apiMessage, Contract, CONTRACT_TYPES, ContractType, Department, Employee, EmployeeStatus, HrApi } from './hr-api';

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
    template: `
        <p-toast />
        <div class="card">
            @if (error()) {
                <p-message severity="error" styleClass="mb-4">{{ error() }}</p-message>
            }
            <p-toolbar styleClass="mb-6">
                <ng-template #start>
                    @if (canWrite()) {
                        <p-button label="New" icon="pi pi-plus" severity="secondary" (onClick)="openNew()" />
                    }
                </ng-template>
                <ng-template #end>
                    <p-button label="Export" icon="pi pi-upload" severity="secondary" (onClick)="dt.exportCSV()" />
                </ng-template>
            </p-toolbar>

            <p-table #dt [value]="rows()" [columns]="cols" [rows]="10" [paginator]="true" [paginatorDropdownAppendTo]="'body'" [rowsPerPageOptions]="[10, 20, 50]"
                [globalFilterFields]="['name', 'email', 'jobTitle', 'department', 'manager']" [rowHover]="true" dataKey="id" sortField="name" [sortOrder]="1"
                [loading]="loading()" exportFilename="employees" currentPageReportTemplate="Showing {first} to {last} of {totalRecords} employees"
                [showCurrentPageReport]="true" [tableStyle]="{ 'min-width': '60rem' }">
                <ng-template #caption>
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <h5 class="m-0">Employees</h5>
                        <p-iconfield>
                            <p-inputicon styleClass="pi pi-search" />
                            <input pInputText type="text" (input)="dt.filterGlobal($any($event.target).value, 'contains')" placeholder="Search..." aria-label="Search employees" />
                        </p-iconfield>
                    </div>
                </ng-template>
                <ng-template #header>
                    <tr>
                        <th pSortableColumn="name" style="min-width: 12rem">Name <p-sortIcon field="name" /></th>
                        <th pSortableColumn="email" style="min-width: 14rem">Email <p-sortIcon field="email" /></th>
                        <th pSortableColumn="jobTitle" style="min-width: 10rem">Job title <p-sortIcon field="jobTitle" /></th>
                        <th pSortableColumn="department" style="min-width: 10rem">Department <p-sortIcon field="department" /></th>
                        <th pSortableColumn="manager" style="min-width: 10rem">Manager <p-sortIcon field="manager" /></th>
                        <th pSortableColumn="hireDate" style="min-width: 8rem">Hired <p-sortIcon field="hireDate" /></th>
                        <th pSortableColumn="status" style="min-width: 7rem">Status <p-sortIcon field="status" /></th>
                        <th style="width: 8rem"></th>
                    </tr>
                </ng-template>
                <ng-template #body let-e>
                    <tr>
                        <td>{{ e.name }}</td>
                        <td>{{ e.email }}</td>
                        <td>{{ e.jobTitle ?? '' }}</td>
                        <td>{{ e.department }}</td>
                        <td>{{ e.manager }}</td>
                        <td>{{ e.hireDate }}</td>
                        <td><p-tag [value]="e.status === 'active' ? 'Active' : 'Left'" [severity]="e.status === 'active' ? 'success' : 'secondary'" /></td>
                        <td>
                            @if (canWrite()) {
                                <p-button icon="pi pi-pencil" class="mr-2" [rounded]="true" [outlined]="true" (onClick)="edit(e)" [ariaLabel]="'Edit ' + e.name" />
                            }
                            <p-button icon="pi pi-file" severity="secondary" [rounded]="true" [outlined]="true" (onClick)="openContracts(e)" [ariaLabel]="'Contracts of ' + e.name" />
                        </td>
                    </tr>
                </ng-template>
                <ng-template #emptymessage>
                    <tr><td colspan="8">No employees yet.</td></tr>
                </ng-template>
            </p-table>
        </div>

        <p-dialog [(visible)]="dialog" [style]="{ width: '560px' }" [breakpoints]="{ '640px': '95vw' }" [header]="form.id ? 'Edit employee' : 'New employee'" [modal]="true">
            <ng-template #content>
                <div class="grid grid-cols-12 gap-4">
                    <div class="col-span-12 sm:col-span-6">
                        <label for="emp-first" class="block font-bold mb-2">First name</label>
                        <input type="text" pInputText id="emp-first" [(ngModel)]="form.firstName" required autofocus fluid maxlength="200" />
                        @if (submitted && !form.firstName.trim()) { <small class="text-red-500">Required.</small> }
                    </div>
                    <div class="col-span-12 sm:col-span-6">
                        <label for="emp-last" class="block font-bold mb-2">Last name</label>
                        <input type="text" pInputText id="emp-last" [(ngModel)]="form.lastName" required fluid maxlength="200" />
                        @if (submitted && !form.lastName.trim()) { <small class="text-red-500">Required.</small> }
                    </div>
                    <div class="col-span-12">
                        <label for="emp-email" class="block font-bold mb-2">Email</label>
                        <input type="email" pInputText id="emp-email" [(ngModel)]="form.email" required fluid maxlength="320" />
                        @if (submitted && !form.email.trim()) { <small class="text-red-500">Required.</small> }
                    </div>
                    <div class="col-span-12 sm:col-span-6">
                        <label for="emp-title" class="block font-bold mb-2">Job title</label>
                        <input type="text" pInputText id="emp-title" [(ngModel)]="form.jobTitle" fluid maxlength="200" />
                    </div>
                    <div class="col-span-12 sm:col-span-6">
                        <label for="emp-hire" class="block font-bold mb-2">Hire date</label>
                        <input type="date" pInputText id="emp-hire" [(ngModel)]="form.hireDate" required fluid />
                        @if (submitted && !form.hireDate) { <small class="text-red-500">Required.</small> }
                    </div>
                    <div class="col-span-12 sm:col-span-6">
                        <label for="emp-dep" class="block font-bold mb-2">Department</label>
                        <p-select [(ngModel)]="form.departmentId" inputId="emp-dep" [options]="departments()" optionLabel="name" optionValue="id"
                            [filter]="true" filterBy="name" placeholder="Select a department" appendTo="body" fluid />
                        @if (submitted && !form.departmentId) { <small class="text-red-500">Required.</small> }
                    </div>
                    <div class="col-span-12 sm:col-span-6">
                        <label for="emp-manager" class="block font-bold mb-2">Manager</label>
                        <p-select [(ngModel)]="form.managerId" inputId="emp-manager" [options]="managerOptions()" optionLabel="name" optionValue="id"
                            [showClear]="true" [filter]="true" filterBy="name" placeholder="None" appendTo="body" fluid />
                    </div>
                    <div class="col-span-12">
                        <label for="emp-user" class="block font-bold mb-2">Login id <span class="font-normal text-muted-color text-sm">(optional: links the person's sign-in to this record)</span></label>
                        <input type="text" pInputText id="emp-user" [(ngModel)]="form.userId" fluid placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
                        @if (submitted && form.userId.trim() && !uuid(form.userId.trim())) { <small class="text-red-500">Must be the user's id (a UUID).</small> }
                    </div>
                    @if (form.id) {
                        <div class="col-span-12 sm:col-span-6">
                            <label for="emp-status" class="block font-bold mb-2">Status</label>
                            <p-select [(ngModel)]="form.status" inputId="emp-status" [options]="statuses" optionLabel="label" optionValue="value" appendTo="body" fluid />
                        </div>
                        @if (form.status === 'left') {
                            <div class="col-span-12 sm:col-span-6">
                                <label for="emp-left" class="block font-bold mb-2">Left on</label>
                                <input type="date" pInputText id="emp-left" [(ngModel)]="form.leftOn" fluid />
                            </div>
                        }
                    }
                </div>
            </ng-template>
            <ng-template #footer>
                <p-button label="Cancel" icon="pi pi-times" text (onClick)="dialog = false" />
                <p-button label="Save" icon="pi pi-check" [disabled]="busy()" (onClick)="save()" />
            </ng-template>
        </p-dialog>

        <p-dialog [(visible)]="contractsDialog" [style]="{ width: '640px' }" [breakpoints]="{ '700px': '95vw' }" [header]="'Contracts — ' + (contractsOf()?.name ?? '')" [modal]="true">
            <ng-template #content>
                <p-table [value]="contracts()" [loading]="contractsLoading()" sortField="startDate" [sortOrder]="-1">
                    <ng-template #header>
                        <tr><th>Type</th><th>Start</th><th>End</th></tr>
                    </ng-template>
                    <ng-template #body let-c>
                        <tr><td>{{ typeLabel(c.type) }}</td><td>{{ c.startDate }}</td><td>{{ c.endDate ?? '—' }}</td></tr>
                    </ng-template>
                    <ng-template #emptymessage>
                        <tr><td colspan="3">No contracts.</td></tr>
                    </ng-template>
                </p-table>

                @if (canWrite() && contractsOf()?.status === 'active') {
                    <div class="font-semibold mt-6 mb-3">Add a contract</div>
                    <div class="grid grid-cols-12 gap-4">
                        <div class="col-span-12 sm:col-span-4">
                            <label for="ct-type" class="block font-bold mb-2">Type</label>
                            <p-select [(ngModel)]="contract.type" inputId="ct-type" [options]="contractTypes" optionLabel="label" optionValue="value" appendTo="body" fluid />
                        </div>
                        <div class="col-span-6 sm:col-span-4">
                            <label for="ct-start" class="block font-bold mb-2">Start</label>
                            <input type="date" pInputText id="ct-start" [(ngModel)]="contract.startDate" fluid />
                        </div>
                        <div class="col-span-6 sm:col-span-4">
                            <label for="ct-end" class="block font-bold mb-2">End @if (contract.type !== 'fixed_term') { <span class="font-normal text-muted-color text-sm">(optional)</span> }</label>
                            <input type="date" pInputText id="ct-end" [(ngModel)]="contract.endDate" fluid />
                        </div>
                    </div>
                    <div class="flex justify-end mt-4">
                        <p-button label="Add contract" icon="pi pi-plus" [disabled]="busy() || !contract.startDate" (onClick)="addContract()" />
                    </div>
                }
            </ng-template>
        </p-dialog>
    `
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
