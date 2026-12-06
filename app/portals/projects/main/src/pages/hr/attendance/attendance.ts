import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { MessageModule } from 'primeng/message';
import { ToastModule } from 'primeng/toast';
import { apiMessage } from '@/api/api-message';
import { HrApi } from '../hr-api';
import { AttendanceEntry, AttendanceSettings, AttendanceView, Employee, GeoLocation } from '../hr.models';
import { AttendanceClock } from './attendance-clock/attendance-clock';
import { AttendanceEntryDialog, AttendanceEntryForm } from './attendance-entry-dialog/attendance-entry-dialog';
import { AttendanceRow, hours, localDay, toRows } from './attendance-format';
import { AttendanceSettingsDialog } from './attendance-settings-dialog/attendance-settings-dialog';
import { AttendanceTable } from './attendance-table/attendance-table';

/** The browser's position: asked when the company requires it, or silently when already allowed; null otherwise. */
async function position(required: boolean): Promise<GeoLocation | null> {
    if (!navigator.geolocation) return null;
    const granted = await navigator.permissions?.query({ name: 'geolocation' }).then((p) => p.state === 'granted').catch(() => false);
    if (!required && !granted) return null;
    return new Promise((resolve) => navigator.geolocation.getCurrentPosition(
        (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }),
        () => resolve(null), { enableHighAccuracy: true, timeout: 10_000 }));
}

// Attendance: the caller's punch card, and the entries they may see. Who may correct is decided by the backend
// (direct manager, or hr.attendance.manage over the employee, never oneself); rows carry canEdit.
@Component({
    selector: 'app-hr-attendance',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ConfirmDialogModule, MessageModule, ToastModule, AttendanceClock, AttendanceEntryDialog, AttendanceSettingsDialog, AttendanceTable],
    providers: [MessageService, ConfirmationService],
    templateUrl: './attendance.html'
})
export class Attendance {
    private api = inject(HrApi);
    private toast = inject(MessageService);
    private confirm = inject(ConfirmationService);
    private entryDialog = viewChild.required(AttendanceEntryDialog);
    settingsDialog = viewChild.required(AttendanceSettingsDialog);

    entries = signal<AttendanceEntry[]>([]);
    settings = signal<AttendanceSettings>({ timezone: 'Africa/Tunis', requireLocation: false, lateGraceMinutes: 5 });
    me = signal<Employee | null>(null);
    employees = signal<Employee[]>([]);
    from = signal(localDay(-6));
    to = signal(localDay());

    view = signal<AttendanceView>('mine');
    views = computed(() => [...(this.me() ? [{ label: 'Mine', value: 'mine' as const }] : []), { label: 'Team', value: 'team' as const }]);
    rows = computed(() => toRows(this.entries().filter((e) => (this.view() === 'mine') === (e.employeeId === this.me()?.id))));
    open = computed(() => this.entries().find((e) => e.employeeId === this.me()?.id && !e.clockOut) ?? null);
    today = computed(() => hours(this.entries().filter((e) => e.employeeId === this.me()?.id && e.workDate === localDay()).reduce((n, e) => n + (e.minutes ?? 0), 0)));
    canPunch = computed(() => !!this.me() && this.api.can('hr.attendance.write'));
    /** People the caller may add entries for: their reports, or everyone visible with hr.attendance.manage (the backend narrows by scope). */
    addable = computed(() => {
        const me = this.me()?.id, all = this.api.can('hr.attendance.manage');
        return this.employees().filter((e) => e.id !== me && (all || e.managerId === me)).map((e) => ({ id: e.id, name: `${e.firstName} ${e.lastName}` }));
    });
    canConfigure = computed(() => this.api.can('hr.attendance.manage'));

    loading = signal(true);
    busy = signal(false);
    error = signal('');

    constructor() {
        this.init();
        // A new date range reloads the entries.
        effect(() => {
            const [from, to] = [this.from(), this.to()];
            if (from && to) untracked(() => void this.loadEntries(from, to));
        });
    }

    async punch(kind: 'clock-in' | 'clock-out') {
        this.busy.set(true);
        try {
            await this.api.punch(kind, await position(this.settings().requireLocation));
            this.toast.add({ severity: 'success', summary: kind === 'clock-in' ? 'Clocked in' : 'Clocked out', life: 3000 });
            await this.loadEntries(this.from(), this.to());
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not recorded', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    openEntry(row: AttendanceRow | null) {
        this.entryDialog().open(row);
    }

    async saveEntry(f: AttendanceEntryForm) {
        await this.run('Saved', async () => {
            if (f.id) await this.api.correctAttendance(f.id, { clockIn: f.clockIn, clockOut: f.clockOut, note: f.note });
            else await this.api.addAttendance({ employeeId: f.employeeId!, clockIn: f.clockIn, clockOut: f.clockOut, note: f.note });
            this.entryDialog().visible.set(false);
        });
    }

    remove(r: AttendanceRow) {
        this.confirm.confirm({
            header: 'Confirm', icon: 'pi pi-exclamation-triangle',
            message: `Delete ${r.employeeName}'s entry of ${r.workDate} (${r.inTime}–${r.outTime})?`,
            accept: () => this.run('Deleted', () => this.api.deleteAttendance(r.id))
        });
    }

    async saveSettings(s: AttendanceSettings) {
        await this.run('Settings saved', async () => {
            this.settings.set(await this.api.saveAttendanceSettings(s));
            this.settingsDialog().visible.set(false);
        });
    }

    private async run(done: string, fn: () => Promise<unknown>) {
        this.busy.set(true);
        try {
            await fn();
            this.toast.add({ severity: 'success', summary: done, life: 3000 });
            await this.loadEntries(this.from(), this.to());
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    private async init() {
        try {
            await this.api.ready;
            // No employee record for this login (an admin, say) is normal: they only see and correct others' entries.
            const [me, settings, employees] = await Promise.all([
                this.api.me().catch(() => null),
                this.api.attendanceSettings(),
                this.api.can('hr.employee.read') ? this.api.employees().catch(() => []) : Promise.resolve([])
            ]);
            this.me.set(me);
            this.settings.set(settings);
            this.employees.set(employees);
            if (!me) this.view.set('team');
        } catch (e) {
            this.error.set(apiMessage(e));
        }
    }

    private async loadEntries(from: string, to: string) {
        this.loading.set(true);
        try {
            this.entries.set(await this.api.attendance(from, to));
            this.error.set('');
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }
}
