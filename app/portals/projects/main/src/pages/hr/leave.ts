import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { DialogModule } from 'primeng/dialog';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { SelectButtonModule } from 'primeng/selectbutton';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { TextareaModule } from 'primeng/textarea';
import { ToastModule } from 'primeng/toast';
import { ToolbarModule } from 'primeng/toolbar';
import { apiMessage, Employee, HrApi, LeaveBalance, LeaveRequest, LeaveStatus, LeaveType } from './hr-api';

type View = 'mine' | 'decide' | 'all';
const SEVERITY: Record<LeaveStatus, 'warn' | 'success' | 'danger' | 'secondary'> = { pending: 'warn', approved: 'success', rejected: 'danger', cancelled: 'secondary' };
const LABEL: Record<LeaveStatus, string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };

/** Monday–Friday between two ISO dates, inclusive; the backend computes the same and is the one that counts. */
function workingDays(start: string, end: string): number {
    if (!start || !end || end < start) return 0;
    let n = 0;
    for (let d = new Date(start + 'T00:00:00Z'); d <= new Date(end + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
        if (d.getUTCDay() % 6 !== 0) n++;
    }
    return n;
}

// Leave: the caller's balances, the requests they can see, and the decisions they may take.
// Who may approve is decided by the backend (direct manager, or hr.leave.approve over the employee); rows carry canDecide.
@Component({
    selector: 'app-hr-leave',
    imports: [FormsModule, ButtonModule, CheckboxModule, ConfirmDialogModule, DialogModule, IconFieldModule, InputIconModule, InputNumberModule, InputTextModule,
        MessageModule, SelectModule, SelectButtonModule, TableModule, TagModule, TextareaModule, ToastModule, ToolbarModule],
    providers: [MessageService, ConfirmationService],
    template: `
        <p-toast />
        <p-confirmdialog [style]="{ width: '450px' }" />

        @if (balances().length) {
            <div class="grid grid-cols-12 gap-4 mb-4">
                @for (b of balances(); track b.leaveTypeId) {
                    <div class="col-span-12 sm:col-span-6 xl:col-span-3">
                        <div class="card mb-0">
                            <div class="text-muted-color font-medium mb-2">{{ b.leaveTypeName }} {{ b.year }}</div>
                            <div class="text-surface-900 dark:text-surface-0 font-semibold text-3xl">{{ b.remaining }} <span class="text-base font-normal text-muted-color">of {{ b.allowance }} days left</span></div>
                            <div class="text-muted-color text-sm mt-2">{{ b.taken }} taken · {{ b.pending }} pending</div>
                        </div>
                    </div>
                }
            </div>
        }

        <div class="card">
            @if (error()) {
                <p-message severity="error" styleClass="mb-4">{{ error() }}</p-message>
            }
            <p-toolbar styleClass="mb-6">
                <ng-template #start>
                    @if (canRequest()) {
                        <p-button label="Request leave" icon="pi pi-plus" severity="secondary" class="mr-2" (onClick)="openRequest()" />
                    }
                    @if (canManageTypes()) {
                        <p-button label="Leave types" icon="pi pi-cog" severity="secondary" [outlined]="true" (onClick)="typesDialog = true" />
                    }
                </ng-template>
                <ng-template #end>
                    <p-button label="Export" icon="pi pi-upload" severity="secondary" (onClick)="dt.exportCSV()" />
                </ng-template>
            </p-toolbar>

            <p-table #dt [value]="rows()" [columns]="cols" [rows]="10" [paginator]="true" [paginatorDropdownAppendTo]="'body'" [rowsPerPageOptions]="[10, 20, 50]"
                [globalFilterFields]="['employeeName', 'leaveTypeName', 'reason', 'status']" [rowHover]="true" dataKey="id"
                [loading]="loading()" exportFilename="leave" currentPageReportTemplate="Showing {first} to {last} of {totalRecords} requests"
                [showCurrentPageReport]="true" [tableStyle]="{ 'min-width': '56rem' }">
                <ng-template #caption>
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <p-selectbutton [options]="views()" [ngModel]="view" (ngModelChange)="setView($event)" optionLabel="label" optionValue="value" [allowEmpty]="false" aria-label="Which requests" />
                        <p-iconfield>
                            <p-inputicon styleClass="pi pi-search" />
                            <input pInputText type="text" (input)="dt.filterGlobal($any($event.target).value, 'contains')" placeholder="Search..." aria-label="Search leave requests" />
                        </p-iconfield>
                    </div>
                </ng-template>
                <ng-template #header>
                    <tr>
                        <th pSortableColumn="employeeName" style="min-width: 12rem">Employee <p-sortIcon field="employeeName" /></th>
                        <th pSortableColumn="leaveTypeName" style="min-width: 8rem">Type <p-sortIcon field="leaveTypeName" /></th>
                        <th pSortableColumn="startDate" style="min-width: 8rem">From <p-sortIcon field="startDate" /></th>
                        <th pSortableColumn="endDate" style="min-width: 8rem">To <p-sortIcon field="endDate" /></th>
                        <th pSortableColumn="days" style="min-width: 5rem">Days <p-sortIcon field="days" /></th>
                        <th style="min-width: 12rem">Reason</th>
                        <th pSortableColumn="status" style="min-width: 7rem">Status <p-sortIcon field="status" /></th>
                        <th style="width: 10rem"></th>
                    </tr>
                </ng-template>
                <ng-template #body let-r>
                    <tr>
                        <td>{{ r.employeeName }}</td>
                        <td>{{ r.leaveTypeName }}</td>
                        <td>{{ r.startDate }}</td>
                        <td>{{ r.endDate }}</td>
                        <td>{{ r.days }}</td>
                        <td>
                            {{ r.reason ?? '' }}
                            @if (r.decisionNote) { <div class="text-muted-color text-sm">Note: {{ r.decisionNote }}</div> }
                        </td>
                        <td><p-tag [value]="label(r.status)" [severity]="severity(r.status)" /></td>
                        <td>
                            @if (r.canDecide) {
                                <p-button icon="pi pi-check" severity="success" class="mr-2" [rounded]="true" [outlined]="true" (onClick)="openDecision(r, 'approve')" [ariaLabel]="'Approve leave of ' + r.employeeName" />
                                <p-button icon="pi pi-times" severity="danger" class="mr-2" [rounded]="true" [outlined]="true" (onClick)="openDecision(r, 'reject')" [ariaLabel]="'Reject leave of ' + r.employeeName" />
                            }
                            @if (r.canCancel) {
                                <p-button icon="pi pi-ban" severity="secondary" [rounded]="true" [outlined]="true" (onClick)="cancel(r)" [ariaLabel]="'Cancel leave of ' + r.employeeName" />
                            }
                        </td>
                    </tr>
                </ng-template>
                <ng-template #emptymessage>
                    <tr><td colspan="8">No leave requests here.</td></tr>
                </ng-template>
            </p-table>
        </div>

        <p-dialog [(visible)]="requestDialog" [style]="{ width: '520px' }" [breakpoints]="{ '640px': '95vw' }" header="Request leave" [modal]="true">
            <ng-template #content>
                <div class="grid grid-cols-12 gap-4">
                    @if (others().length) {
                        <div class="col-span-12">
                            <label for="lv-emp" class="block font-bold mb-2">Employee</label>
                            <p-select [(ngModel)]="form.employeeId" inputId="lv-emp" [options]="others()" optionLabel="name" optionValue="id"
                                [filter]="true" filterBy="name" placeholder="Select an employee" appendTo="body" fluid />
                            @if (submitted && !form.employeeId) { <small class="text-red-500">Required.</small> }
                        </div>
                    }
                    <div class="col-span-12">
                        <label for="lv-type" class="block font-bold mb-2">Type</label>
                        <p-select [(ngModel)]="form.leaveTypeId" inputId="lv-type" [options]="types()" optionLabel="name" optionValue="id" placeholder="Select a type" appendTo="body" fluid />
                        @if (submitted && !form.leaveTypeId) { <small class="text-red-500">Required.</small> }
                        @if (!types().length) { <small class="text-muted-color">No leave types yet: HR must create them first.</small> }
                    </div>
                    <div class="col-span-6">
                        <label for="lv-start" class="block font-bold mb-2">From</label>
                        <input type="date" pInputText id="lv-start" [(ngModel)]="form.startDate" fluid />
                        @if (submitted && !form.startDate) { <small class="text-red-500">Required.</small> }
                    </div>
                    <div class="col-span-6">
                        <label for="lv-end" class="block font-bold mb-2">To</label>
                        <input type="date" pInputText id="lv-end" [(ngModel)]="form.endDate" [min]="form.startDate" fluid />
                        @if (submitted && !form.endDate) { <small class="text-red-500">Required.</small> }
                        @if (form.endDate && form.startDate && form.endDate < form.startDate) { <small class="text-red-500">Ends before it starts.</small> }
                    </div>
                    <div class="col-span-12 text-muted-color">{{ days() }} working day{{ days() === 1 ? '' : 's' }} (Monday to Friday)</div>
                    <div class="col-span-12">
                        <label for="lv-reason" class="block font-bold mb-2">Reason <span class="font-normal text-muted-color text-sm">(optional)</span></label>
                        <textarea pTextarea id="lv-reason" [(ngModel)]="form.reason" rows="3" fluid maxlength="1000"></textarea>
                    </div>
                </div>
            </ng-template>
            <ng-template #footer>
                <p-button label="Cancel" icon="pi pi-times" text (onClick)="requestDialog = false" />
                <p-button label="Send request" icon="pi pi-send" [disabled]="busy()" (onClick)="submitRequest()" />
            </ng-template>
        </p-dialog>

        <p-dialog [(visible)]="decisionDialog" [style]="{ width: '450px' }" [breakpoints]="{ '640px': '95vw' }"
            [header]="(decision === 'approve' ? 'Approve' : 'Reject') + ' — ' + (deciding?.employeeName ?? '')" [modal]="true">
            <ng-template #content>
                @if (deciding) {
                    <p class="mt-0">{{ deciding.leaveTypeName }}, {{ deciding.startDate }} to {{ deciding.endDate }} ({{ deciding.days }} days).</p>
                }
                <label for="lv-note" class="block font-bold mb-2">Note <span class="font-normal text-muted-color text-sm">(optional, shown to the employee)</span></label>
                <textarea pTextarea id="lv-note" [(ngModel)]="note" rows="3" fluid maxlength="1000"></textarea>
            </ng-template>
            <ng-template #footer>
                <p-button label="Back" icon="pi pi-times" text (onClick)="decisionDialog = false" />
                <p-button [label]="decision === 'approve' ? 'Approve' : 'Reject'" [icon]="decision === 'approve' ? 'pi pi-check' : 'pi pi-times'"
                    [severity]="decision === 'approve' ? 'success' : 'danger'" [disabled]="busy()" (onClick)="decide()" />
            </ng-template>
        </p-dialog>

        <p-dialog [(visible)]="typesDialog" [style]="{ width: '640px' }" [breakpoints]="{ '700px': '95vw' }" header="Leave types" [modal]="true">
            <ng-template #content>
                <p-table [value]="types()" sortField="name" [sortOrder]="1">
                    <ng-template #header>
                        <tr><th>Name</th><th>Paid</th><th>Days per year</th><th style="width: 4rem"></th></tr>
                    </ng-template>
                    <ng-template #body let-t>
                        <tr>
                            <td>{{ t.name }}</td>
                            <td>{{ t.paid ? 'Yes' : 'No' }}</td>
                            <td>{{ t.annualDays ?? 'No balance' }}</td>
                            <td><p-button icon="pi pi-pencil" [rounded]="true" [outlined]="true" (onClick)="editType(t)" [ariaLabel]="'Edit ' + t.name" /></td>
                        </tr>
                    </ng-template>
                    <ng-template #emptymessage>
                        <tr><td colspan="4">No leave types yet.</td></tr>
                    </ng-template>
                </p-table>

                <div class="font-semibold mt-6 mb-3">{{ typeForm.id ? 'Edit ' + typeForm.name : 'Add a type' }}</div>
                <div class="grid grid-cols-12 gap-4 items-end">
                    <div class="col-span-12 sm:col-span-5">
                        <label for="lt-name" class="block font-bold mb-2">Name</label>
                        <input type="text" pInputText id="lt-name" [(ngModel)]="typeForm.name" fluid maxlength="200" />
                    </div>
                    <div class="col-span-6 sm:col-span-4">
                        <label for="lt-days" class="block font-bold mb-2">Days per year</label>
                        <p-inputnumber [(ngModel)]="typeForm.annualDays" inputId="lt-days" [min]="0.5" [max]="365" [minFractionDigits]="0" [maxFractionDigits]="1" placeholder="No balance" fluid />
                    </div>
                    <div class="col-span-6 sm:col-span-3 flex items-center gap-2 pb-2">
                        <p-checkbox [(ngModel)]="typeForm.paid" [binary]="true" inputId="lt-paid" />
                        <label for="lt-paid">Paid</label>
                    </div>
                </div>
                <small class="text-muted-color">Leave the days empty for leave that is not counted against a balance (sick, unpaid).</small>
                <div class="flex justify-end gap-2 mt-4">
                    @if (typeForm.id) { <p-button label="New type" text (onClick)="resetType()" /> }
                    <p-button [label]="typeForm.id ? 'Save' : 'Add type'" icon="pi pi-check" [disabled]="busy() || !typeForm.name.trim()" (onClick)="saveType()" />
                </div>
            </ng-template>
        </p-dialog>
    `
})
export class Leave implements OnInit {
    private api = inject(HrApi);
    private toast = inject(MessageService);
    private confirm = inject(ConfirmationService);

    requests = signal<LeaveRequest[]>([]);
    types = signal<LeaveType[]>([]);
    balances = signal<LeaveBalance[]>([]);
    me = signal<Employee | null>(null);
    /** Employees the caller may file for, besides themselves; empty when they can only file their own. */
    employees = signal<Employee[]>([]);

    view: View = 'mine';
    private viewSig = signal<View>('mine');
    views = computed(() => [
        ...(this.me() ? [{ label: 'Mine', value: 'mine' }] : []),
        { label: 'To decide', value: 'decide' },
        { label: 'All', value: 'all' }
    ]);
    rows = computed(() => {
        const v = this.viewSig(), me = this.me()?.id;
        return this.requests().filter((r) => v === 'all' || (v === 'mine' ? r.employeeId === me : r.canDecide && r.status === 'pending'));
    });
    others = computed(() =>
        this.employees().filter((e) => e.status === 'active').map((e) => ({ id: e.id, name: `${e.firstName} ${e.lastName}${e.id === this.me()?.id ? ' (me)' : ''}` }))
    );
    canRequest = computed(() => this.api.can('hr.leave.write') && (!!this.me() || this.others().length > 0));
    canManageTypes = computed(() => this.api.can('hr.leave.approve'));

    cols = [
        { field: 'employeeName', header: 'Employee' }, { field: 'leaveTypeName', header: 'Type' }, { field: 'startDate', header: 'From' },
        { field: 'endDate', header: 'To' }, { field: 'days', header: 'Days' }, { field: 'reason', header: 'Reason' }, { field: 'status', header: 'Status' }
    ];

    loading = signal(true);
    busy = signal(false);
    error = signal('');

    requestDialog = false;
    submitted = false;
    form = { employeeId: null as string | null, leaveTypeId: null as string | null, startDate: '', endDate: '', reason: '' };
    days = () => workingDays(this.form.startDate, this.form.endDate);

    decisionDialog = false;
    decision: 'approve' | 'reject' = 'approve';
    deciding: LeaveRequest | null = null;
    note = '';

    typesDialog = false;
    typeForm = { id: null as string | null, name: '', paid: true, annualDays: null as number | null };

    label = (s: LeaveStatus) => LABEL[s];
    severity = (s: LeaveStatus) => SEVERITY[s];

    async ngOnInit() {
        await this.load();
        if (!this.me()) this.setView('decide');
        else this.setView('mine');
    }

    setView(v: View) {
        this.view = v;
        this.viewSig.set(v);
    }

    openRequest() {
        this.form = { employeeId: this.me()?.id ?? null, leaveTypeId: null, startDate: '', endDate: '', reason: '' };
        this.submitted = false;
        this.requestDialog = true;
    }

    async submitRequest() {
        this.submitted = true;
        const f = this.form;
        if (!f.leaveTypeId || !f.startDate || !f.endDate || f.endDate < f.startDate || (this.others().length && !f.employeeId)) return;
        this.busy.set(true);
        try {
            await this.api.requestLeave({
                ...(f.employeeId && f.employeeId !== this.me()?.id ? { employeeId: f.employeeId } : {}),
                leaveTypeId: f.leaveTypeId, startDate: f.startDate, endDate: f.endDate, ...(f.reason.trim() ? { reason: f.reason.trim() } : {})
            });
            this.requestDialog = false;
            this.toast.add({ severity: 'success', summary: 'Request sent', detail: `${f.startDate} to ${f.endDate}`, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not sent', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    openDecision(r: LeaveRequest, d: 'approve' | 'reject') {
        this.deciding = r;
        this.decision = d;
        this.note = '';
        this.decisionDialog = true;
    }

    async decide() {
        const r = this.deciding;
        if (!r) return;
        this.busy.set(true);
        try {
            await this.api.decideLeave(r.id, this.decision, this.note.trim() || undefined);
            this.decisionDialog = false;
            this.toast.add({ severity: 'success', summary: this.decision === 'approve' ? 'Approved' : 'Rejected', detail: r.employeeName, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    cancel(r: LeaveRequest) {
        this.confirm.confirm({
            header: 'Confirm',
            icon: 'pi pi-exclamation-triangle',
            message: `Cancel ${r.employeeName}'s ${r.leaveTypeName.toLowerCase()} from ${r.startDate} to ${r.endDate}?`,
            accept: async () => {
                try {
                    await this.api.cancelLeave(r.id);
                    this.toast.add({ severity: 'success', summary: 'Cancelled', detail: r.employeeName, life: 3000 });
                    await this.load();
                } catch (e) {
                    this.toast.add({ severity: 'error', summary: 'Not cancelled', detail: apiMessage(e), life: 6000 });
                }
            }
        });
    }

    editType(t: LeaveType) {
        this.typeForm = { id: t.id, name: t.name, paid: t.paid, annualDays: t.annualDays };
    }

    resetType() {
        this.typeForm = { id: null, name: '', paid: true, annualDays: null };
    }

    async saveType() {
        const t = this.typeForm;
        const body = { name: t.name.trim(), paid: t.paid, annualDays: t.annualDays ?? null };
        this.busy.set(true);
        try {
            if (t.id) await this.api.updateLeaveType(t.id, body);
            else await this.api.createLeaveType(body);
            this.toast.add({ severity: 'success', summary: 'Saved', detail: body.name, life: 3000 });
            this.resetType();
            this.types.set(await this.api.leaveTypes());
            this.balances.set(this.me() ? await this.api.leaveBalances() : []);
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    private async load() {
        this.loading.set(true);
        this.error.set('');
        try {
            await this.api.ready;
            // No employee record for this login (an admin, say) is normal: they only see and decide others' requests.
            const me = await this.api.me().catch(() => null);
            this.me.set(me);
            const [requests, types, balances, employees] = await Promise.all([
                this.api.leaveRequests(),
                this.api.leaveTypes(),
                me ? this.api.leaveBalances() : Promise.resolve([]),
                // Filing for someone else needs to see them; without hr.employee.read the caller files only their own.
                this.api.can('hr.employee.read') && this.api.can('hr.leave.write') ? this.api.employees().catch(() => []) : Promise.resolve([])
            ]);
            this.requests.set(requests);
            this.types.set(types);
            this.balances.set(balances);
            // A list holding only the caller adds nothing to the dialog.
            this.employees.set(employees.length === 1 && employees[0].id === me?.id ? [] : employees);
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }
}
