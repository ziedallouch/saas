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
import { apiMessage, Department, HrApi } from './hr-api';

interface Row extends Department { path: string; employees: number }

// Freya's CRUD page applied to the org tree: a flat table with each department's full path.
@Component({
    selector: 'app-hr-departments',
    imports: [FormsModule, ButtonModule, ConfirmDialogModule, DialogModule, IconFieldModule, InputIconModule, InputTextModule, MessageModule, SelectModule, TableModule, ToastModule, ToolbarModule],
    providers: [MessageService, ConfirmationService],
    template: `
        <p-toast />
        <p-confirmdialog [style]="{ width: '450px' }" />
        <div class="card">
            @if (error()) {
                <p-message severity="error" styleClass="mb-4">{{ error() }}</p-message>
            }
            @if (canWrite()) {
                <p-toolbar styleClass="mb-6">
                    <ng-template #start>
                        <p-button label="New" icon="pi pi-plus" severity="secondary" (onClick)="openNew()" />
                    </ng-template>
                </p-toolbar>
            }

            <p-table #dt [value]="rows()" [rows]="10" [paginator]="true" [paginatorDropdownAppendTo]="'body'" [rowsPerPageOptions]="[10, 20, 50]"
                [globalFilterFields]="['name', 'path']" [rowHover]="true" dataKey="id" sortField="path" [sortOrder]="1" [loading]="loading()"
                currentPageReportTemplate="Showing {first} to {last} of {totalRecords} departments" [showCurrentPageReport]="true" [tableStyle]="{ 'min-width': '40rem' }">
                <ng-template #caption>
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <h5 class="m-0">Departments</h5>
                        <p-iconfield>
                            <p-inputicon styleClass="pi pi-search" />
                            <input pInputText type="text" (input)="dt.filterGlobal($any($event.target).value, 'contains')" placeholder="Search..." aria-label="Search departments" />
                        </p-iconfield>
                    </div>
                </ng-template>
                <ng-template #header>
                    <tr>
                        <th pSortableColumn="name" style="min-width: 12rem">Name <p-sortIcon field="name" /></th>
                        <th pSortableColumn="path" style="min-width: 16rem">Path <p-sortIcon field="path" /></th>
                        <th pSortableColumn="employees" style="width: 9rem">Employees <p-sortIcon field="employees" /></th>
                        @if (canWrite()) {
                            <th style="width: 8rem"></th>
                        }
                    </tr>
                </ng-template>
                <ng-template #body let-d>
                    <tr>
                        <td>{{ d.name }}</td>
                        <td class="text-muted-color">{{ d.path }}</td>
                        <td>{{ d.employees }}</td>
                        @if (canWrite()) {
                            <td>
                                <p-button icon="pi pi-pencil" class="mr-2" [rounded]="true" [outlined]="true" (onClick)="edit(d)" [ariaLabel]="'Edit ' + d.name" />
                                <p-button icon="pi pi-trash" severity="danger" [rounded]="true" [outlined]="true" (onClick)="confirmDelete(d)" [ariaLabel]="'Delete ' + d.name" />
                            </td>
                        }
                    </tr>
                </ng-template>
                <ng-template #emptymessage>
                    <tr><td colspan="4">No departments yet.</td></tr>
                </ng-template>
            </p-table>
        </div>

        <p-dialog [(visible)]="dialog" [style]="{ width: '450px' }" [breakpoints]="{ '575px': '95vw' }" [header]="form.id ? 'Edit department' : 'New department'" [modal]="true">
            <ng-template #content>
                <div class="flex flex-col gap-6">
                    <div>
                        <label for="dep-name" class="block font-bold mb-3">Name</label>
                        <input type="text" pInputText id="dep-name" [(ngModel)]="form.name" required autofocus fluid maxlength="200" />
                        @if (submitted && !form.name.trim()) {
                            <small class="text-red-500">Name is required.</small>
                        }
                    </div>
                    <div>
                        <label for="dep-parent" class="block font-bold mb-3">Parent department</label>
                        <p-select [(ngModel)]="form.parentId" inputId="dep-parent" [options]="parentOptions()" optionLabel="path" optionValue="id"
                            [showClear]="true" [filter]="true" filterBy="path" placeholder="None (top level)" appendTo="body" fluid />
                    </div>
                </div>
            </ng-template>
            <ng-template #footer>
                <p-button label="Cancel" icon="pi pi-times" text (onClick)="dialog = false" />
                <p-button label="Save" icon="pi pi-check" [disabled]="busy()" (onClick)="save()" />
            </ng-template>
        </p-dialog>
    `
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
