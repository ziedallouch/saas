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
import { Employee, LeaveView, MissionOrder } from '../hr.models';
import { MissionDialog, MissionForm } from './mission-dialog/mission-dialog';
import { MissionTable } from './mission-table/mission-table';

// Mission orders: the ones the caller can see, filing new ones, and the workflow decisions they may take (same engine as leave).
@Component({
    selector: 'app-hr-missions',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ConfirmDialogModule, MessageModule, ToastModule, DecisionDialog, MissionDialog, MissionTable],
    providers: [MessageService, ConfirmationService],
    template: `
        <p-toast />
        <p-confirmdialog [style]="{ width: '450px' }" />
        <div class="card">
            @if (error()) {
                <p-message severity="error" styleClass="mb-4">{{ error() }}</p-message>
            }
            <app-mission-table [rows]="rows()" [loading]="loading()" [views]="views()" [(view)]="view" [canCreate]="canCreate()"
                (create)="openNew()" (decide)="openDecision($event)" (edit)="missionDialog().openEdit($event)" (cancelMission)="withdraw($event)" />
        </div>
        <app-mission-dialog [others]="others()" [busy]="busy()" (save)="submit($event)" />
        <app-decision-dialog [busy]="busy()" (save)="decide($event)" />
    `
})
export class Missions implements OnInit {
    private api = inject(HrApi);
    private workflow = inject(WorkflowApi);
    private toast = inject(MessageService);
    private confirm = inject(ConfirmationService);
    private route = inject(ActivatedRoute);
    missionDialog = viewChild.required(MissionDialog);
    private decisionDialog = viewChild.required(DecisionDialog);

    missions = signal<MissionOrder[]>([]);
    me = signal<Employee | null>(null);
    employees = signal<Employee[]>([]);
    view = signal<LeaveView>('mine');
    views = computed(() => [
        ...(this.me() ? [{ label: 'Mine', value: 'mine' }] : []),
        { label: 'To decide', value: 'decide' },
        { label: 'All', value: 'all' }
    ]);
    rows = computed(() => {
        const v = this.view(), me = this.me()?.id;
        return this.missions().filter((m) => v === 'all' || (v === 'mine' ? m.employeeId === me : !!m.workflow?.choices.length));
    });
    others = computed(() =>
        this.employees().filter((e) => e.status === 'active').map((e) => ({ id: e.id, name: `${e.firstName} ${e.lastName}${e.id === this.me()?.id ? ' (me)' : ''}` }))
    );
    canCreate = computed(() => this.api.can('hr.mission.write') && (!!this.me() || this.others().length > 0));

    loading = signal(true);
    busy = signal(false);
    error = signal('');

    async ngOnInit() {
        await this.load();
        this.view.set(this.me() && this.route.snapshot.queryParamMap.get('view') !== 'decide' ? 'mine' : 'decide');
    }

    openNew() {
        this.missionDialog().open(this.me()?.id ?? null);
    }

    async submit(f: MissionForm) {
        const { id: _, employeeId: __, ...rest } = f;
        const fields = { ...rest, transportMode: f.transportMode! }; // the dialog refuses to emit without one
        this.busy.set(true);
        try {
            if (f.id) await this.api.resubmitMission(f.id, fields);
            else await this.api.createMission({ ...(f.employeeId && f.employeeId !== this.me()?.id ? { employeeId: f.employeeId } : {}), ...fields });
            this.missionDialog().visible.set(false);
            this.toast.add({ severity: 'success', summary: f.id ? 'Mission resubmitted' : 'Mission sent for approval', detail: `${f.destination}, ${f.startDate} to ${f.endDate}`, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not sent', detail: apiMessage(e), life: 6000 });
            if (f.id && e instanceof HttpErrorResponse && e.status === 409) {
                this.missionDialog().visible.set(false);
                await this.load();
            }
        } finally {
            this.busy.set(false);
        }
    }

    openDecision(m: MissionOrder) {
        const w = m.workflow;
        if (w) this.decisionDialog().open({ requestId: w.requestId, revision: w.revision, title: m.employeeName, summary: `${m.destination}, ${m.startDate} to ${m.endDate}. ${m.purpose}`, choices: w.choices });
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
            if (e instanceof HttpErrorResponse && e.status === 409) {
                this.decisionDialog().visible.set(false);
                await this.load();
            }
        } finally {
            this.busy.set(false);
        }
    }

    withdraw(m: MissionOrder) {
        this.confirm.confirm({
            header: 'Confirm',
            icon: 'pi pi-exclamation-triangle',
            message: `Withdraw ${m.employeeName}'s mission to ${m.destination} (${m.startDate} to ${m.endDate})?`,
            accept: async () => {
                try {
                    await this.api.cancelMission(m.id);
                    this.toast.add({ severity: 'success', summary: 'Withdrawn', detail: m.destination, life: 3000 });
                    await this.load();
                } catch (e) {
                    this.toast.add({ severity: 'error', summary: 'Not withdrawn', detail: apiMessage(e), life: 6000 });
                }
            }
        });
    }

    private async load() {
        this.loading.set(true);
        this.error.set('');
        try {
            await this.api.ready;
            const me = await this.api.me().catch(() => null); // no employee record (an admin) is normal
            this.me.set(me);
            const [missions, employees] = await Promise.all([
                this.api.missions(),
                this.api.can('hr.employee.read') && this.api.can('hr.mission.write') ? this.api.employees().catch(() => []) : Promise.resolve([])
            ]);
            this.missions.set(missions);
            this.employees.set(employees.length === 1 && employees[0].id === me?.id ? [] : employees);
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }
}
