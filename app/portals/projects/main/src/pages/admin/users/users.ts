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
import { apiMessage } from '../../hr/hr-api';
import { AdminApi } from '../admin-api';
import { Role, Scope, SCOPES, TenantUser } from '../admin.models';

type Row = TenantUser & { name: string; rolesText: string };
type RoleRow = { roleId: string | null; scope: Scope };

// Tenant users: add a login, enable or disable it, and give it roles with a scope.
@Component({
    selector: 'app-admin-users',
    imports: [FormsModule, ButtonModule, ConfirmDialogModule, DialogModule, IconFieldModule, InputIconModule, InputTextModule, MessageModule, PasswordModule, SelectModule, TableModule, TagModule, ToastModule, ToolbarModule],
    providers: [MessageService, ConfirmationService],
    templateUrl: './users.html'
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
