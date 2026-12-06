import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MessageModule } from 'primeng/message';
import { localDay } from '../attendance/attendance-format';
import { DepartmentOption, departmentOptions } from '../department-options';
import { apiMessage } from '@/api/api-message';
import { HrApi } from '../hr-api';
import { ReportRow } from '../hr.models';
import { addDays, dayLabel, mondayOf, monthLabel, monthOf } from '../planning/planning-format';
import { ReportDaysDialog } from './report-days-dialog/report-days-dialog';
import { ReportPeriod, ReportTable } from './report-table/report-table';

// Time report: presence against planning for one department, by week or month. Computed by the backend on read;
// who appears is decided there (planning and attendance read, or the department manager over the subtree).
@Component({
    selector: 'app-hr-report',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MessageModule, ReportDaysDialog, ReportTable],
    template: `
        <div class="card">
            @if (error()) { <p-message severity="error" styleClass="mb-4">{{ error() }}</p-message> }
            <app-report-table [rows]="rows()" [loading]="loading()" [departments]="departments()" [(departmentId)]="departmentId" [(period)]="period"
                [label]="label()" (shift)="shift($event)" (open)="selected.set($event); detail.set(true)" />
        </div>
        <app-report-days-dialog [row]="selected()" [(visible)]="detail" />
    `
})
export class Report {
    private api = inject(HrApi);

    departments = signal<DepartmentOption[]>([]);
    departmentId = signal<string | null>(null);
    period = signal<ReportPeriod>('week');
    /** Any day inside the period shown. */
    anchor = signal(localDay());
    rows = signal<ReportRow[]>([]);
    selected = signal<ReportRow | null>(null);
    detail = signal(false);
    loading = signal(true);
    error = signal('');

    range = computed((): [string, string] => {
        const a = this.anchor();
        if (this.period() === 'month') return monthOf(a);
        const from = mondayOf(a);
        return [from, addDays(from, 6)];
    });
    label = computed(() => (this.period() === 'month' ? monthLabel(this.anchor()) : `Week of ${dayLabel(this.range()[0])}`));

    constructor() {
        this.init();
        effect(() => {
            const [departmentId, [from, to]] = [this.departmentId(), this.range()];
            if (departmentId) untracked(() => void this.load(departmentId, from, to));
        });
    }

    shift(n: number) {
        if (this.period() === 'week') return this.anchor.set(addDays(this.anchor(), 7 * n));
        const d = new Date(`${this.range()[0]}T00:00:00Z`);
        d.setUTCMonth(d.getUTCMonth() + n);
        this.anchor.set(d.toISOString().slice(0, 10));
    }

    private async load(departmentId: string, from: string, to: string) {
        this.loading.set(true);
        try {
            this.rows.set(await this.api.report({ departmentId, from, to }));
            this.error.set('');
        } catch (e) {
            this.rows.set([]);
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }

    private async init() {
        try {
            const { list, start } = await departmentOptions(this.api);
            this.departments.set(list);
            this.departmentId.set(start);
            if (!start) this.loading.set(false);
        } catch (e) {
            this.error.set(apiMessage(e));
            this.loading.set(false);
        }
    }
}
