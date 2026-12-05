import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { DialogModule } from 'primeng/dialog';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { TableModule } from 'primeng/table';
import { ToastModule } from 'primeng/toast';
import { ToolbarModule } from 'primeng/toolbar';
import { apiMessage, HrApi } from '../hr-api';
import { Department } from '../hr.models';

interface Row extends Department { path: string; employees: number }

// Freya's CRUD page applied to the org tree: a flat table with each department's full path.
@Component({
    selector: 'app-hr-departments',
    imports: [FormsModule, ButtonModule, ConfirmDialogModule, DialogModule, IconFieldModule, InputIconModule, InputTextModule, MessageModule, SelectModule, TableModule, ToastModule, ToolbarModule],
    providers: [MessageService, ConfirmationService],
    templateUrl: './departments.html'
})
export class Departments implements OnInit {
    private api = inject(HrApi);
    private toast = inject(MessageService);
    private confirm = inject(ConfirmationService);

    departments = signal<Department[]>([]);
    counts = signal<Map<string, number>>(new Map());
    rows = computed<Row[]>(() => {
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
    /** A department cannot move under itself or its subtree; the backend refuses it too (409). */
    parentOptions = computed(() => {
        const self = this.form.id;
        return this.rows().filter((r) => !self || !this.isInSubtree(r.id, self));
    });
    canWrite = computed(() => this.api.can('hr.department.write'));

    loading = signal(true);
    busy = signal(false);
    error = signal('');
    dialog = false;
    submitted = false;
    form: { id?: string; name: string; parentId: string | null } = { name: '', parentId: null };

    async ngOnInit() {
        await this.load();
    }

    openNew() {
        this.form = { name: '', parentId: null };
        this.submitted = false;
        this.dialog = true;
    }

    edit(d: Row) {
        this.form = { id: d.id, name: d.name, parentId: d.parentId };
        this.submitted = false;
        this.dialog = true;
    }

    async save() {
        this.submitted = true;
        const name = this.form.name.trim();
        if (!name) return;
        this.busy.set(true);
        try {
            if (this.form.id) await this.api.updateDepartment(this.form.id, { name, parentId: this.form.parentId ?? null });
            else await this.api.createDepartment({ name, parentId: this.form.parentId ?? null });
            this.dialog = false;
            this.toast.add({ severity: 'success', summary: 'Saved', detail: name, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    confirmDelete(d: Row) {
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

    private isInSubtree(id: string, root: string) {
        const byId = new Map(this.departments().map((d) => [d.id, d]));
        const seen = new Set<string>();
        for (let c = byId.get(id); c && !seen.has(c.id); c = c.parentId ? byId.get(c.parentId) : undefined) {
            if (c.id === root) return true;
            seen.add(c.id);
        }
        return false;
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
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }
}
