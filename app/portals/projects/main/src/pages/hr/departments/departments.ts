import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal, viewChild } from '@angular/core';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { MessageModule } from 'primeng/message';
import { ToastModule } from 'primeng/toast';
import { ToolbarModule } from 'primeng/toolbar';
import { apiMessage } from '@/api/api-message';
import { HrApi } from '../hr-api';
import { Department, DepartmentRow } from '../hr.models';
import { DepartmentDialog, DepartmentForm } from './department-dialog/department-dialog';
import { DepartmentTable } from './department-table/department-table';

// Freya's CRUD page applied to the org tree: a flat table with each department's full path.
@Component({
    selector: 'app-hr-departments',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ButtonModule, ConfirmDialogModule, MessageModule, ToastModule, ToolbarModule, DepartmentDialog, DepartmentTable],
    providers: [MessageService, ConfirmationService],
    templateUrl: './departments.html'
})
export class Departments implements OnInit {
    private api = inject(HrApi);
    private toast = inject(MessageService);
    private confirm = inject(ConfirmationService);
    dialog = viewChild.required(DepartmentDialog);

    departments = signal<Department[]>([]);
    counts = signal<Map<string, number>>(new Map());
    people = signal<{ id: string; name: string }[]>([]);
    rows = computed<DepartmentRow[]>(() => {
        const byId = new Map(this.departments().map((d) => [d.id, d]));
        const path = (d: Department) => {
            const names: string[] = [];
            const seen = new Set<string>();
            // A parent outside the caller's scope is not in the list: the path starts at the first visible ancestor.
            for (let c: Department | undefined = d; c && !seen.has(c.id); c = c.parentId ? byId.get(c.parentId) : undefined) {
                seen.add(c.id);
                names.unshift(c.name);
            }
            return names.join(' / ');
        };
        return this.departments().map((d) => ({ ...d, path: path(d), employees: this.counts().get(d.id) ?? 0 }));
    });
    canWrite = computed(() => this.api.can('hr.department.write'));

    loading = signal(true);
    busy = signal(false);
    error = signal('');

    async ngOnInit() {
        await this.load();
    }

    async save({ id, ...body }: DepartmentForm) {
        this.busy.set(true);
        try {
            if (id) await this.api.updateDepartment(id, body);
            else await this.api.createDepartment(body);
            this.dialog().visible.set(false);
            this.toast.add({ severity: 'success', summary: 'Saved', detail: body.name, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    confirmDelete(d: DepartmentRow) {
        this.confirm.confirm({
            header: 'Confirm',
            icon: 'pi pi-exclamation-triangle',
            message: `Delete ${d.name}? A department with employees or sub-departments cannot be deleted.`,
            accept: async () => {
                try {
                    await this.api.deleteDepartment(d.id);
                    this.toast.add({ severity: 'success', summary: 'Deleted', detail: d.name, life: 3000 });
                    await this.load();
                } catch (e) {
                    this.toast.add({ severity: 'error', summary: 'Not deleted', detail: apiMessage(e), life: 6000 });
                }
            }
        });
    }

    private async load() {
        this.loading.set(true);
        this.error.set('');
        try {
            await this.api.ready;
            this.departments.set(await this.api.departments());
            // Head counts are a convenience: without hr.employee.read they stay at 0.
            const employees = this.api.can('hr.employee.read') ? await this.api.employees().catch(() => []) : [];
            const counts = new Map<string, number>();
            for (const e of employees) if (e.status === 'active') counts.set(e.departmentId, (counts.get(e.departmentId) ?? 0) + 1);
            this.counts.set(counts);
            this.people.set(employees.filter((e) => e.status === 'active').map((e) => ({ id: e.id, name: `${e.firstName} ${e.lastName}` })));
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }
}
