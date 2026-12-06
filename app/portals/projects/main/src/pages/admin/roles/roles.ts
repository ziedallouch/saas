import { ChangeDetectionStrategy, Component, inject, OnInit, signal, viewChild } from '@angular/core';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { MessageModule } from 'primeng/message';
import { ToastModule } from 'primeng/toast';
import { apiMessage } from '@/api/api-message';
import { AdminApi } from '../admin-api';
import { CatalogModule, Role } from '../admin.models';
import { RoleDialog } from './role-dialog/role-dialog';
import { RoleTable } from './role-table/role-table';

// Roles: system roles (module defaults) are read-only, custom ones are composed from permissions.
@Component({
    selector: 'app-admin-roles',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ConfirmDialogModule, MessageModule, ToastModule, RoleDialog, RoleTable],
    providers: [MessageService, ConfirmationService],
    templateUrl: './roles.html'
})
export class Roles implements OnInit {
    private api = inject(AdminApi);
    private toast = inject(MessageService);
    private confirm = inject(ConfirmationService);
    dialog = viewChild.required(RoleDialog);

    roles = signal<Role[]>([]);
    modules = signal<CatalogModule[]>([]);
    grantable = signal<string[]>([]);

    loading = signal(true);
    busy = signal(false);
    error = signal('');

    ngOnInit() {
        return this.load();
    }

    async save({ id, ...body }: { id?: string; name: string; permissions: string[] }) {
        this.busy.set(true);
        try {
            if (id) await this.api.updateRole(id, body);
            else await this.api.createRole(body);
            this.dialog().visible.set(false);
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
            const [roles, modules, grantable] = await Promise.all([this.api.roles(), this.api.catalog().catch(() => []), this.api.grantable()]);
            this.roles.set(roles);
            this.modules.set(modules);
            this.grantable.set(grantable);
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }
}
