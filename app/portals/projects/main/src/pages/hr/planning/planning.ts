import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { MessageModule } from 'primeng/message';
import { ToastModule } from 'primeng/toast';
import { localDay } from '../attendance/attendance-format';
import { apiMessage } from '@/api/api-message';
import { HrApi } from '../hr-api';
import { departmentOptions } from '../department-options';
import { Holiday, PatternAssignment, PlannedDay, PlanRow, WorkPattern } from '../hr.models';
import { AssignForm, PlanningAssignDialog } from './planning-assign-dialog/planning-assign-dialog';
import { PlanningDayDialog, PlanningDayForm } from './planning-day-dialog/planning-day-dialog';
import { PlanningHolidaysDialog } from './planning-holidays-dialog/planning-holidays-dialog';
import { addDays, mondayOf, monthOf } from './planning-format';
import { PlanningMonth } from './planning-month/planning-month';
import { PatternForm, PlanningPatternsDialog } from './planning-patterns-dialog/planning-patterns-dialog';
import { PlanningWeekGrid } from './planning-week-grid/planning-week-grid';

// Planning: one department's week (confirm / reopen), or one employee's month. Who may edit, override a confirmed
// day or confirm is decided by the backend (hr.planning.* scopes, or the department manager over their subtree,
// never oneself); rows carry canEdit / canOverrideConfirmed / canConfirm.
@Component({
    selector: 'app-hr-planning',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ConfirmDialogModule, MessageModule, ToastModule, PlanningAssignDialog, PlanningDayDialog, PlanningHolidaysDialog, PlanningMonth, PlanningPatternsDialog, PlanningWeekGrid],
    providers: [MessageService, ConfirmationService],
    templateUrl: './planning.html'
})
export class Planning {
    private api = inject(HrApi);
    private toast = inject(MessageService);
    private confirm = inject(ConfirmationService);
    private dayDialog = viewChild.required(PlanningDayDialog);
    private assignDialog = viewChild.required(PlanningAssignDialog);
    patternsDialog = viewChild.required(PlanningPatternsDialog);
    holidaysDialog = viewChild.required(PlanningHolidaysDialog);

    departments = signal<{ id: string; path: string }[]>([]);
    departmentId = signal<string | null>(null);
    weekStart = signal(mondayOf(localDay()));
    rows = signal<PlanRow[]>([]);
    /** The employee whose month is shown; null shows the week grid. */
    person = signal<{ id: string; name: string } | null>(null);
    month = signal(localDay());
    monthRow = signal<PlanRow | null>(null);
    patterns = signal<WorkPattern[]>([]);
    assignments = signal<PatternAssignment[]>([]);
    /** Who the assign dialog offers in group mode; empty for one employee. */
    assignPeople = signal<{ id: string; name: string }[]>([]);
    holidays = signal<Holiday[]>([]);
    holidayYear = signal(new Date().getFullYear());
    canManagePatterns = computed(() => this.api.can('hr.planning.write'));

    loading = signal(true);
    busy = signal(false);
    error = signal('');

    constructor() {
        this.init();
        effect(() => {
            const [departmentId, weekStart, person] = [this.departmentId(), this.weekStart(), this.person()];
            if (!person && departmentId) untracked(() => void this.guard(async () => this.rows.set(await this.api.plan({ departmentId, from: weekStart, to: addDays(weekStart, 6) }))));
        });
        effect(() => {
            const [person, month] = [this.person(), this.month()];
            if (person) untracked(() => void this.loadMonth(person.id, month));
        });
        effect(() => {
            const [visible, year] = [this.holidaysDialog().visible(), this.holidayYear()];
            if (visible) untracked(() => void this.guard(async () => this.holidays.set(await this.api.holidays(year))));
        });
    }

    shiftWeek(days: number) {
        this.weekStart.set(addDays(this.weekStart(), days));
    }

    shiftMonth(n: number) {
        const [first] = monthOf(this.month());
        const d = new Date(`${first}T00:00:00Z`);
        d.setUTCMonth(d.getUTCMonth() + n);
        this.month.set(d.toISOString().slice(0, 10));
    }

    openEmployee(r: PlanRow) {
        this.month.set(this.weekStart());
        this.person.set({ id: r.employeeId, name: r.name });
    }

    openDay(employeeId: string, name: string, day: PlannedDay) {
        this.dayDialog().open(employeeId, name, day);
    }

    saveDay(f: PlanningDayForm) {
        return this.act('Saved', async () => {
            await this.api.planDay(f);
            this.dayDialog().visible.set(false);
        });
    }

    week(action: 'confirm' | 'reopen') {
        const departmentId = this.departmentId();
        if (!departmentId) return;
        this.confirm.confirm({
            header: action === 'confirm' ? 'Confirm the week' : 'Reopen the week', icon: 'pi pi-exclamation-triangle',
            message: action === 'confirm' ? 'Lock this week for everyone you may confirm? Only the department manager can change a locked day.' : 'Unlock this week? It follows patterns and changes again.',
            accept: () => this.act(action === 'confirm' ? 'Week confirmed' : 'Week reopened', async () => {
                const r = await this.api.planWeek(action, { departmentId, weekStart: this.weekStart() });
                const skipped = r.skipped.map((s) => `${s.name} (${s.reason})`).join('; ');
                if (skipped) this.toast.add({ severity: 'info', summary: 'Not included', detail: skipped, life: 8000 });
            })
        });
    }

    async openAssign() {
        const p = this.person();
        if (!p) return;
        this.assignPeople.set([]);
        await this.guard(async () => this.assignments.set(await this.api.assignments(p.id)));
        this.assignDialog().open(p.name, monthOf(this.month())[0], [p.id]);
    }

    /** The department week: every row the caller may edit, all preselected. */
    openGroupAssign() {
        const people = this.rows().filter((r) => r.canEdit).map((r) => ({ id: r.employeeId, name: r.name }));
        this.assignPeople.set(people);
        const dept = this.departments().find((d) => d.id === this.departmentId())?.path ?? 'department';
        this.assignDialog().open(dept, this.weekStart(), people.map((p) => p.id));
    }

    assign({ employeeIds, ...a }: AssignForm) {
        if (!this.assignPeople().length) {
            return this.act('Pattern assigned', async () => this.assignments.set(await this.api.assign({ employeeId: employeeIds[0], ...a })));
        }
        // shortcut: one request per employee, fine for a department; a bulk endpoint if groups get to hundreds.
        return this.act('Pattern assigned', async () => {
            const name = new Map(this.assignPeople().map((p) => [p.id, p.name]));
            const failed: string[] = [];
            for (const employeeId of employeeIds) {
                try { await this.api.assign({ employeeId, ...a }); } catch (e) { failed.push(`${name.get(employeeId)}: ${apiMessage(e)}`); }
            }
            if (failed.length) this.toast.add({ severity: 'warn', summary: `${failed.length} not assigned`, detail: failed.join('; '), life: 8000 });
            if (failed.length === employeeIds.length) throw new Error('nobody was assigned');
            this.assignDialog().visible.set(false);
        });
    }

    unassign(a: PatternAssignment) {
        return this.act('Assignment removed', async () => {
            await this.api.unassign(a.id);
            this.assignments.set(await this.api.assignments(a.employeeId));
        });
    }

    savePattern({ id, ...body }: PatternForm) {
        return this.act('Pattern saved', async () => {
            if (id) await this.api.updatePattern(id, body);
            else await this.api.createPattern(body);
            this.patterns.set(await this.api.patterns());
            this.patternsDialog().edit(null);
        });
    }

    deletePattern(p: WorkPattern) {
        return this.act('Pattern deleted', async () => {
            await this.api.deletePattern(p.id);
            this.patterns.set(await this.api.patterns());
        });
    }

    addHoliday(h: { day: string; name: string }) {
        return this.act('Holiday added', async () => {
            await this.api.createHoliday(h);
            this.holidays.set(await this.api.holidays(this.holidayYear()));
            this.holidaysDialog().reset();
        });
    }

    deleteHoliday(h: Holiday) {
        return this.act('Holiday deleted', async () => {
            await this.api.deleteHoliday(h.id);
            this.holidays.set(await this.api.holidays(this.holidayYear()));
        });
    }

    /** Runs a change, then reloads whichever view is shown. */
    private async act(done: string, fn: () => Promise<unknown>) {
        this.busy.set(true);
        try {
            await fn();
            this.toast.add({ severity: 'success', summary: done, life: 3000 });
            const p = this.person(), d = this.departmentId();
            if (p) await this.loadMonth(p.id, this.month());
            else if (d) this.rows.set(await this.api.plan({ departmentId: d, from: this.weekStart(), to: addDays(this.weekStart(), 6) }));
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    private async loadMonth(employeeId: string, month: string) {
        const [from, to] = monthOf(month);
        await this.guard(async () => this.monthRow.set((await this.api.plan({ employeeId, from, to }))[0] ?? null));
    }

    private async guard(fn: () => Promise<unknown>) {
        this.loading.set(true);
        try {
            await fn();
            this.error.set('');
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }

    private async init() {
        await this.guard(async () => {
            const [{ list, start }, patterns] = await Promise.all([
                departmentOptions(this.api),
                this.api.ready.then(() => (this.api.can('hr.planning.read') ? this.api.patterns().catch(() => []) : []))
            ]);
            this.departments.set(list);
            this.patterns.set(patterns);
            this.departmentId.set(start);
        });
    }
}
