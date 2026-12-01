import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { ToastModule } from 'primeng/toast';
import { ToolbarModule } from 'primeng/toolbar';
import { apiMessage } from '../hr/hr-api';
import { AdminApi, CatalogModule, Role } from './admin-api';

// Roles: system roles (module defaults) are read-only, custom ones are composed from permissions.
// No endpoint lists permissions: the pickable ones are those the existing roles carry, and the system
// roles carry every permission a module manifest declares. Grouped by module code, named from /catalog.
@Component({
    selector: 'app-admin-roles',
    imports: [FormsModule, ButtonModule, CheckboxModule, ConfirmDialogModule, DialogModule, InputTextModule, MessageModule, TableModule, TagModule, ToastModule, ToolbarModule],
    providers: [MessageService, ConfirmationService],
    template: `
        <p-toast />
        <p-confirmdialog [style]="{ width: '450px' }" />
        <div class="card">
            @if (error()) {
                <p-message severity="error" styleClass="mb-4">{{ error() }}</p-message>
            }
            <p-toolbar styleClass="mb-6">
                <ng-template #start>
                    <p-button label="New role" icon="pi pi-plus" severity="secondary" (onClick)="show()" />
                </ng-template>
            </p-toolbar>

            <p-table [value]="roles()" [rowHover]="true" dataKey="id" sortField="name" [sortOrder]="1" [loading]="loading()" [tableStyle]="{ 'min-width': '40rem' }">
                <ng-template #caption><h5 class="m-0">Roles</h5></ng-template>
                <ng-template #header>
                    <tr>
                        <th pSortableColumn="name" style="min-width: 14rem">Name <p-sortIcon field="name" /></th>
                        <th style="min-width: 8rem">Type</th>
                        <th style="min-width: 8rem">Permissions</th>
                        <th style="width: 8rem"></th>
                    </tr>
                </ng-template>
                <ng-template #body let-r>
                    <tr>
                        <td>{{ r.name }}</td>
                        <td><p-tag [value]="r.isSystem ? 'System' : 'Custom'" [severity]="r.isSystem ? 'info' : 'secondary'" /></td>
                        <td>{{ r.permissions.length }}</td>
                        <td>
                            <p-button [icon]="r.isSystem ? 'pi pi-eye' : 'pi pi-pencil'" class="mr-2" [rounded]="true" [outlined]="true" (onClick)="show(r)"
                                [ariaLabel]="(r.isSystem ? 'View ' : 'Edit ') + r.name" />
                            @if (!r.isSystem) {
                                <p-button icon="pi pi-trash" severity="danger" [rounded]="true" [outlined]="true" (onClick)="confirmDelete(r)" [ariaLabel]="'Delete ' + r.name" />
                            }
                        </td>
                    </tr>
                </ng-template>
                <ng-template #emptymessage>
                    <tr><td colspan="4">No roles yet.</td></tr>
                </ng-template>
            </p-table>
        </div>

        <p-dialog [(visible)]="dialog" [style]="{ width: '640px' }" [breakpoints]="{ '700px': '95vw' }" [header]="readOnly ? 'Role (system, read-only)' : id ? 'Edit role' : 'New role'" [modal]="true">
            <ng-template #content>
                <label for="role-name" class="block font-bold mb-2">Name</label>
                <input type="text" pInputText id="role-name" [(ngModel)]="name" [disabled]="readOnly" required autofocus fluid maxlength="100" />
                @if (submitted && !name.trim()) { <small class="text-red-500">Required.</small> }

                <div class="font-bold mt-6 mb-2">Permissions</div>
                @for (g of groups(); track g.code) {
                    <div class="mb-4">
                        <div class="font-semibold mb-2">{{ g.name }}</div>
                        <div class="grid grid-cols-12 gap-2">
                            @for (p of g.permissions; track p) {
                                <div class="col-span-12 sm:col-span-6 flex items-center gap-2">
                                    <p-checkbox [inputId]="'perm-' + p" [value]="p" [(ngModel)]="selected" [disabled]="readOnly" />
                                    <label [for]="'perm-' + p">{{ p }}</label>
                                </div>
                            }
                        </div>
                    </div>
                } @empty {
                    <p class="text-muted-color">No permissions available.</p>
                }
            </ng-template>
            <ng-template #footer>
                <p-button [label]="readOnly ? 'Close' : 'Cancel'" icon="pi pi-times" text (onClick)="dialog = false" />
                @if (!readOnly) {
                    <p-button label="Save" icon="pi pi-check" [disabled]="busy()" (onClick)="save()" />
                }
            </ng-template>
        </p-dialog>
    `
})
export class Roles implements OnInit {
    private api = inject(AdminApi);
    private toast = inject(MessageService);
    private confirm = inject(ConfirmationService);

    roles = signal<Role[]>([]);
    modules = signal<CatalogModule[]>([]);
    private held = signal<string[]>([]);
    /** Every known permission plus the open role's own (it may hold one since deprecated), by module code. */
    groups = computed(() => {
        const all = new Set([...this.roles().flatMap((r) => r.permissions), ...this.held()]);
        const names = new Map(this.modules().map((m) => [m.code, m.name]));
        const byModule = new Map<string, string[]>();
        for (const p of [...all].sort()) byModule.set(p.split('.')[0], [...(byModule.get(p.split('.')[0]) ?? []), p]);
        return [...byModule].map(([code, permissions]) => ({ code, name: names.get(code) ?? code, permissions }));
    });

    loading = signal(true);
    busy = signal(false);
    error = signal('');
    dialog = false;
    submitted = false;
    readOnly = false;
    id?: string;
    name = '';
    selected: string[] = [];

    ngOnInit() {
        return this.load();
    }

    show(r?: Role) {
        this.id = r?.id;
        this.name = r?.name ?? '';
        this.selected = [...(r?.permissions ?? [])];
        this.held.set(r?.permissions ?? []);
        this.readOnly = !!r?.isSystem;
        this.submitted = false;
        this.dialog = true;
    }

    async save() {
        this.submitted = true;
        if (!this.name.trim()) return;
        const body = { name: this.name.trim(), permissions: this.selected };
        this.busy.set(true);
        try {
            if (this.id) await this.api.updateRole(this.id, body);
            else await this.api.createRole(body);
            this.dialog = false;
            this.toast.add({ severity: 'success', summary: 'Saved', detail: body.name, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    confirmDelete(r: Role) {
        this.confirm.confirm({
            header: 'Confirm',
            icon: 'pi pi-exclamation-triangle',
            message: `Delete ${r.name}? Users holding it lose its permissions.`,
            accept: async () => {
                try {
                    await this.api.deleteRole(r.id);
                    this.toast.add({ severity: 'success', summary: 'Deleted', detail: r.name, life: 3000 });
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
            const [roles, modules] = await Promise.all([this.api.roles(), this.api.catalog().catch(() => [])]);
            this.roles.set(roles);
            this.modules.set(modules);
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }
}
