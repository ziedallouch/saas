import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal, viewChild } from '@angular/core';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { MessageModule } from 'primeng/message';
import { ToastModule } from 'primeng/toast';
import { currentUser } from '@/auth/auth';
import { apiMessage } from '@/api/api-message';
import { AdminApi } from '../admin-api';
import { Role, Scope, TenantUser, UserRow } from '../admin.models';
import { NewUser, NewUserDialog } from './new-user-dialog/new-user-dialog';
import { UserRolesDialog } from './user-roles-dialog/user-roles-dialog';
import { UserTable } from './user-table/user-table';

// Tenant users: add a login, enable or disable it, and give it roles with a scope.
@Component({
    selector: 'app-admin-users',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ConfirmDialogModule, MessageModule, ToastModule, NewUserDialog, UserRolesDialog, UserTable],
    providers: [MessageService, ConfirmationService],
    templateUrl: './users.html'
})
export class Users implements OnInit {
    private api = inject(AdminApi);
    private toast = inject(MessageService);
    private confirm = inject(ConfirmationService);
    newUserDialog = viewChild.required(NewUserDialog);
    rolesDialog = viewChild.required(UserRolesDialog);

    me = currentUser().id;
    users = signal<TenantUser[]>([]);
    roles = signal<Role[]>([]);
    rows = computed<UserRow[]>(() =>
        this.users().map((u) => ({ ...u, name: `${u.firstName} ${u.lastName}`.trim() || u.email, rolesText: u.roles.map((r) => r.roleName).join(' ') }))
    );

    loading = signal(true);
    busy = signal(false);
    error = signal('');

    ngOnInit() {
        return this.load();
    }

    async create(u: NewUser) {
        this.busy.set(true);
        try {
            await this.api.createUser(u);
            this.newUserDialog().visible.set(false);
            this.toast.add({ severity: 'success', summary: 'User created', detail: u.email, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not created', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    async saveRoles({ user: u, roles }: { user: UserRow; roles: { roleId: string; scope: Scope }[] }) {
        this.busy.set(true);
        try {
            await this.api.setUserRoles(u.id, roles);
            this.rolesDialog().visible.set(false);
            this.toast.add({ severity: 'success', summary: 'Roles saved', detail: u.name, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    confirmStatus(u: UserRow) {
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
