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
import { apiMessage, HrApi } from '../hr-api';
import { Employee, LeaveBalance, LeaveRequest, LeaveStatus, LeaveType } from '../hr.models';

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
    templateUrl: './leave.html'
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
