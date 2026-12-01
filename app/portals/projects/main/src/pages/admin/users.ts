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
import { PasswordModule } from 'primeng/password';
import { SelectModule } from 'primeng/select';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { ToastModule } from 'primeng/toast';
import { ToolbarModule } from 'primeng/toolbar';
import { currentUser } from '@/auth/auth';
import { apiMessage } from '../hr/hr-api';
import { AdminApi, Role, Scope, SCOPES, TenantUser } from './admin-api';

type Row = TenantUser & { name: string; rolesText: string };
type RoleRow = { roleId: string | null; scope: Scope };

// Tenant users: add a login, enable or disable it, and give it roles with a scope.
@Component({
    selector: 'app-admin-users',
    imports: [FormsModule, ButtonModule, ConfirmDialogModule, DialogModule, IconFieldModule, InputIconModule, InputTextModule, MessageModule, PasswordModule, SelectModule, TableModule, TagModule, ToastModule, ToolbarModule],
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
                    <p-button label="New user" icon="pi pi-plus" severity="secondary" (onClick)="openNew()" />
                </ng-template>
            </p-toolbar>

            <p-table #dt [value]="rows()" [rows]="10" [paginator]="true" [paginatorDropdownAppendTo]="'body'" [rowsPerPageOptions]="[10, 20, 50]"
                [globalFilterFields]="['name', 'email', 'rolesText']" [rowHover]="true" dataKey="id" sortField="name" [sortOrder]="1"
                [loading]="loading()" currentPageReportTemplate="Showing {first} to {last} of {totalRecords} users"
                [showCurrentPageReport]="true" [tableStyle]="{ 'min-width': '60rem' }">
                <ng-template #caption>
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <h5 class="m-0">Users</h5>
                        <p-iconfield>
                            <p-inputicon styleClass="pi pi-search" />
                            <input pInputText type="text" (input)="dt.filterGlobal($any($event.target).value, 'contains')" placeholder="Search..." aria-label="Search users" />
                        </p-iconfield>
                    </div>
                </ng-template>
                <ng-template #header>
                    <tr>
                        <th pSortableColumn="name" style="min-width: 12rem">Name <p-sortIcon field="name" /></th>
                        <th pSortableColumn="email" style="min-width: 14rem">Email <p-sortIcon field="email" /></th>
                        <th pSortableColumn="status" style="min-width: 7rem">Status <p-sortIcon field="status" /></th>
                        <th style="min-width: 16rem">Roles</th>
                        <th style="width: 8rem"></th>
                    </tr>
                </ng-template>
                <ng-template #body let-u>
                    <tr>
                        <td>{{ u.name }}</td>
                        <td>{{ u.email }}</td>
                        <td><p-tag [value]="u.status === 'active' ? 'Active' : 'Disabled'" [severity]="u.status === 'active' ? 'success' : 'secondary'" /></td>
                        <td>
                            @for (r of u.roles; track r.roleId) {
                                <p-tag [value]="r.roleName + ' · ' + r.scope" severity="info" styleClass="mr-1 mb-1" />
                            } @empty {
                                <span class="text-muted-color">No roles</span>
                            }
                        </td>
                        <td>
                            <p-button icon="pi pi-shield" class="mr-2" [rounded]="true" [outlined]="true" (onClick)="openRoles(u)" [ariaLabel]="'Roles of ' + u.name" />
                            @if (u.id !== me) {
                            <p-button [icon]="u.status === 'active' ? 'pi pi-ban' : 'pi pi-check-circle'" [severity]="u.status === 'active' ? 'danger' : 'success'" [rounded]="true" [outlined]="true"
                                (onClick)="confirmStatus(u)" [ariaLabel]="(u.status === 'active' ? 'Disable ' : 'Enable ') + u.name" />
                            }
                        </td>
                    </tr>
                </ng-template>
                <ng-template #emptymessage>
                    <tr><td colspan="5">No users yet.</td></tr>
                </ng-template>
            </p-table>
        </div>

        <p-dialog [(visible)]="dialog" [style]="{ width: '560px' }" [breakpoints]="{ '640px': '95vw' }" header="New user" [modal]="true">
            <ng-template #content>
                <div class="grid grid-cols-12 gap-4">
                    <div class="col-span-12 sm:col-span-6">
                        <label for="usr-first" class="block font-bold mb-2">First name</label>
                        <input type="text" pInputText id="usr-first" [(ngModel)]="form.firstName" required autofocus fluid maxlength="100" />
                        @if (submitted && !form.firstName.trim()) { <small class="text-red-500">Required.</small> }
                    </div>
                    <div class="col-span-12 sm:col-span-6">
                        <label for="usr-last" class="block font-bold mb-2">Last name</label>
                        <input type="text" pInputText id="usr-last" [(ngModel)]="form.lastName" required fluid maxlength="100" />
                        @if (submitted && !form.lastName.trim()) { <small class="text-red-500">Required.</small> }
                    </div>
                    <div class="col-span-12">
                        <label for="usr-email" class="block font-bold mb-2">Email</label>
                        <input type="email" pInputText id="usr-email" [(ngModel)]="form.email" required fluid maxlength="254" />
                        @if (submitted && !form.email.trim()) { <small class="text-red-500">Required.</small> }
                    </div>
                    <div class="col-span-12">
                        <label for="usr-pass" class="block font-bold mb-2">Temporary password <span class="font-normal text-muted-color text-sm">(the user must change it at first sign-in)</span></label>
                        <p-password inputId="usr-pass" [(ngModel)]="form.password" [feedback]="false" [toggleMask]="true" fluid />
                        @if (submitted && form.password.length < 8) { <small class="text-red-500">At least 8 characters.</small> }
                    </div>
                </div>
            </ng-template>
            <ng-template #footer>
                <p-button label="Cancel" icon="pi pi-times" text (onClick)="dialog = false" />
                <p-button label="Create" icon="pi pi-check" [disabled]="busy()" (onClick)="create()" />
            </ng-template>
        </p-dialog>

        <p-dialog [(visible)]="rolesDialog" [style]="{ width: '560px' }" [breakpoints]="{ '640px': '95vw' }" [header]="'Roles — ' + (rolesOf()?.name ?? '')" [modal]="true">
            <ng-template #content>
                @for (r of assignments; track r; let i = $index) {
                    <div class="flex items-end gap-2 mb-3">
                        <div class="flex-1">
                            <label [for]="'as-role-' + i" class="block font-bold mb-2">Role</label>
                            <p-select [(ngModel)]="r.roleId" [inputId]="'as-role-' + i" [options]="roleOptions(r)" optionLabel="name" optionValue="id" placeholder="Select a role" appendTo="body" fluid />
                        </div>
                        <div class="flex-1">
                            <label [for]="'as-scope-' + i" class="block font-bold mb-2">Scope</label>
                            <p-select [(ngModel)]="r.scope" [inputId]="'as-scope-' + i" [options]="scopes" optionLabel="label" optionValue="value" appendTo="body" fluid />
                        </div>
                        <p-button icon="pi pi-trash" severity="danger" [rounded]="true" [outlined]="true" (onClick)="assignments.splice(i, 1)" [ariaLabel]="'Remove assignment ' + (i + 1)" />
                    </div>
                } @empty {
                    <p class="text-muted-color">No roles assigned.</p>
                }
                <p-button label="Add role" icon="pi pi-plus" severity="secondary" [outlined]="true" [disabled]="assignments.length >= roles().length" (onClick)="assignments.push({ roleId: null, scope: 'self' })" />
                @if (rolesSubmitted && hasEmptyRow()) { <div><small class="text-red-500">Pick a role for every row.</small></div> }
            </ng-template>
            <ng-template #footer>
                <p-button label="Cancel" icon="pi pi-times" text (onClick)="rolesDialog = false" />
                <p-button label="Save" icon="pi pi-check" [disabled]="busy()" (onClick)="saveRoles()" />
            </ng-template>
        </p-dialog>
    `
})
export class Users implements OnInit {
    private api = inject(AdminApi);
    private toast = inject(MessageService);
    private confirm = inject(ConfirmationService);

    me = currentUser().id;
    users = signal<TenantUser[]>([]);
    roles = signal<Role[]>([]);
    rows = computed<Row[]>(() =>
        this.users().map((u) => ({ ...u, name: `${u.firstName} ${u.lastName}`.trim() || u.email, rolesText: u.roles.map((r) => r.roleName).join(' ') }))
    );
    scopes = SCOPES;

    loading = signal(true);
    busy = signal(false);
    error = signal('');
    dialog = false;
    submitted = false;
    form = { email: '', firstName: '', lastName: '', password: '' };

    rolesDialog = false;
    rolesSubmitted = false;
    rolesOf = signal<Row | null>(null);
    assignments: RoleRow[] = [];

    ngOnInit() {
        return this.load();
    }

    hasEmptyRow = () => this.assignments.some((a) => !a.roleId);

    /** A role may be picked once: other rows' choices are left out of this row's list. */
    roleOptions(row: RoleRow) {
        const taken = new Set(this.assignments.filter((a) => a !== row).map((a) => a.roleId));
        return this.roles().filter((r) => !taken.has(r.id));
    }

    openNew() {
        this.form = { email: '', firstName: '', lastName: '', password: '' };
        this.submitted = false;
        this.dialog = true;
    }

    async create() {
        this.submitted = true;
        const f = this.form;
        if (!f.firstName.trim() || !f.lastName.trim() || !f.email.trim() || f.password.length < 8) return;
        this.busy.set(true);
        try {
            await this.api.createUser({ email: f.email.trim(), firstName: f.firstName.trim(), lastName: f.lastName.trim(), password: f.password });
            this.dialog = false;
            this.toast.add({ severity: 'success', summary: 'User created', detail: f.email.trim(), life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not created', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    openRoles(u: Row) {
        this.rolesOf.set(u);
        this.rolesSubmitted = false;
        this.assignments = u.roles.map((r) => ({ roleId: r.roleId, scope: r.scope }));
        this.rolesDialog = true;
    }

    async saveRoles() {
        this.rolesSubmitted = true;
        const u = this.rolesOf();
        if (!u || this.hasEmptyRow()) return;
        this.busy.set(true);
        try {
            await this.api.setUserRoles(u.id, this.assignments.map((a) => ({ roleId: a.roleId!, scope: a.scope })));
            this.rolesDialog = false;
            this.toast.add({ severity: 'success', summary: 'Roles saved', detail: u.name, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    confirmStatus(u: Row) {
        const disable = u.status === 'active';
        this.confirm.confirm({
            header: 'Confirm',
            icon: 'pi pi-exclamation-triangle',
            message: disable ? `Disable ${u.name}? They are signed out and cannot sign in until re-enabled. Their roles are kept.` : `Enable ${u.name}? They get their previous roles back.`,
            accept: async () => {
                try {
                    await this.api.setStatus(u.id, disable ? 'disabled' : 'active');
                    this.toast.add({ severity: 'success', summary: disable ? 'Disabled' : 'Enabled', detail: u.name, life: 3000 });
                    await this.load();
                } catch (e) {
                    this.toast.add({ severity: 'error', summary: 'Not changed', detail: apiMessage(e), life: 6000 });
                }
            }
        });
    }

    private async load() {
        this.loading.set(true);
        this.error.set('');
        try {
            const [users, roles] = await Promise.all([this.api.users(), this.api.roles()]);
            this.users.set(users);
            this.roles.set(roles);
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }
}
