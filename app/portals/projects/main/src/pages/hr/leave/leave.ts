import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute } from '@angular/router';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal, viewChild } from '@angular/core';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { MessageModule } from 'primeng/message';
import { ToastModule } from 'primeng/toast';
import { apiMessage } from '@/api/api-message';
import { WorkflowApi } from '../../workflow/workflow-api';
import { Decision, DecisionDialog } from '../../workflow/decision-dialog/decision-dialog';
import { HrApi } from '../hr-api';
import { Employee, LeaveBalance, LeaveRequest, LeaveType, LeaveView } from '../hr.models';
import { LeaveBalances } from './leave-balances/leave-balances';
import { LeaveRequestDialog, LeaveRequestForm } from './leave-request-dialog/leave-request-dialog';
import { LeaveRequestTable } from './leave-request-table/leave-request-table';
import { LeaveTypeForm, LeaveTypesDialog } from './leave-types-dialog/leave-types-dialog';

// Leave: the caller's balances, the requests they can see, and the decisions they may take.
// Approval runs on the workflow engine: each row carries its workflow status (choices, canEdit, history); the backend decides who may act.
@Component({
    selector: 'app-hr-leave',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ConfirmDialogModule, MessageModule, ToastModule, LeaveBalances, DecisionDialog, LeaveRequestDialog, LeaveRequestTable, LeaveTypesDialog],
    providers: [MessageService, ConfirmationService],
    templateUrl: './leave.html'
})
export class Leave implements OnInit {
    private api = inject(HrApi);
    private workflow = inject(WorkflowApi);
    private toast = inject(MessageService);
    private confirm = inject(ConfirmationService);
    private route = inject(ActivatedRoute);
    private requestDialog = viewChild.required(LeaveRequestDialog);
    private decisionDialog = viewChild.required(DecisionDialog);
    typesDialog = viewChild.required(LeaveTypesDialog);

    requests = signal<LeaveRequest[]>([]);
    types = signal<LeaveType[]>([]);
    balances = signal<LeaveBalance[]>([]);
    me = signal<Employee | null>(null);
    /** Employees the caller may file for, besides themselves; empty when they can only file their own. */
    employees = signal<Employee[]>([]);

    view = signal<LeaveView>('mine');
    views = computed(() => [
        ...(this.me() ? [{ label: 'Mine', value: 'mine' }] : []),
        { label: 'To decide', value: 'decide' },
        { label: 'All', value: 'all' }
    ]);
    rows = computed(() => {
        const v = this.view(), me = this.me()?.id;
        return this.requests().filter((r) => v === 'all' || (v === 'mine' ? r.employeeId === me : !!r.workflow?.choices.length));
    });
    others = computed(() =>
        this.employees().filter((e) => e.status === 'active').map((e) => ({ id: e.id, name: `${e.firstName} ${e.lastName}${e.id === this.me()?.id ? ' (me)' : ''}` }))
    );
    canRequest = computed(() => this.api.can('hr.leave.write') && (!!this.me() || this.others().length > 0));
    canManageTypes = computed(() => this.api.can('hr.leave.approve'));

    loading = signal(true);
    busy = signal(false);
    error = signal('');

    async ngOnInit() {
        await this.load();
        // ?view=decide comes from My approvals.
        this.view.set(this.me() && this.route.snapshot.queryParamMap.get('view') !== 'decide' ? 'mine' : 'decide');
    }

    openRequest() {
        this.requestDialog().open(this.me()?.id ?? null);
    }

    openEdit(r: LeaveRequest) {
        this.requestDialog().openEdit(r);
    }

    async submitRequest(f: LeaveRequestForm) {
        this.busy.set(true);
        try {
            if (f.id) await this.api.resubmitLeave(f.id, { leaveTypeId: f.leaveTypeId!, startDate: f.startDate, endDate: f.endDate, reason: f.reason.trim() || null });
            else await this.api.requestLeave({
                ...(f.employeeId && f.employeeId !== this.me()?.id ? { employeeId: f.employeeId } : {}),
                leaveTypeId: f.leaveTypeId!, startDate: f.startDate, endDate: f.endDate, ...(f.reason.trim() ? { reason: f.reason.trim() } : {})
            });
            this.requestDialog().visible.set(false);
            this.toast.add({ severity: 'success', summary: f.id ? 'Request resubmitted' : 'Request sent', detail: `${f.startDate} to ${f.endDate}`, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not sent', detail: apiMessage(e), life: 6000 });
            // 409 on resubmit: the request moved since this list loaded (withdrawn, recovered…); show the fresh state.
            if (f.id && e instanceof HttpErrorResponse && e.status === 409) {
                this.requestDialog().visible.set(false);
                await this.load();
            }
        } finally {
            this.busy.set(false);
        }
    }

    openDecision(r: LeaveRequest) {
        const w = r.workflow;
        if (w) this.decisionDialog().open({ requestId: w.requestId, revision: w.revision, title: r.employeeName, summary: `${r.leaveTypeName}, ${r.startDate} to ${r.endDate} (${r.days} days).`, choices: w.choices });
    }

    async decide(d: Decision) {
        this.busy.set(true);
        try {
            await this.workflow.decide(d.requestId, { revision: d.revision, state: d.state, comment: d.comment });
            this.decisionDialog().visible.set(false);
            this.toast.add({ severity: 'success', summary: 'Decision saved', life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
            // 409: the request moved since this list loaded; show the fresh state.
            if (e instanceof HttpErrorResponse && e.status === 409) {
                this.decisionDialog().visible.set(false);
                await this.load();
            }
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

    async saveType(t: LeaveTypeForm) {
        const body = { name: t.name.trim(), paid: t.paid, annualDays: t.annualDays ?? null };
        this.busy.set(true);
        try {
            if (t.id) await this.api.updateLeaveType(t.id, body);
            else await this.api.createLeaveType(body);
            this.toast.add({ severity: 'success', summary: 'Saved', detail: body.name, life: 3000 });
            this.typesDialog().reset();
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
