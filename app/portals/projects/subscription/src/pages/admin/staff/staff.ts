import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal, viewChild } from '@angular/core';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { MessageModule } from 'primeng/message';
import { ToastModule } from 'primeng/toast';
import { apiMessage } from '@/api/api-message';
import { currentUser } from '@/auth/auth';
import { AdminApi } from '../admin-api';
import { NewStaff, PlatformRole, roleLabel, StaffUser } from '../admin.models';
import { StaffDialog } from './staff-dialog/staff-dialog';
import { StaffRow, StaffTable } from './staff-table/staff-table';

// Platform staff (super-admin only): add a login, set its platform roles, enable or disable it.
@Component({
    selector: 'app-staff',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ConfirmDialogModule, MessageModule, ToastModule, StaffDialog, StaffTable],
    providers: [MessageService, ConfirmationService],
    templateUrl: './staff.html'
})
export class Staff implements OnInit {
    private api = inject(AdminApi);
    private toast = inject(MessageService);
    private confirm = inject(ConfirmationService);
    dialog = viewChild.required(StaffDialog);

    allowed = currentUser().roles.includes('super-admin');
    me = currentUser().id;
    users = signal<StaffUser[]>([]);
    rows = computed<StaffRow[]>(() =>
        this.users().map((u) => ({ ...u, name: `${u.firstName} ${u.lastName}`.trim() || u.email, rolesText: u.roles.map(roleLabel).join(' ') }))
    );
    loading = signal(true);
    busy = signal(false);
    error = signal('');

    ngOnInit() {
        return this.allowed ? this.load() : this.loading.set(false);
    }

    create(u: NewStaff) {
        return this.run(() => this.api.createStaff(u), 'Staff user created', u.email);
    }

    saveRoles({ user, roles }: { user: StaffUser; roles: PlatformRole[] }) {
        return this.run(() => this.api.setStaffRoles(user.id, roles), 'Roles saved', user.email);
    }

    confirmStatus(u: StaffRow) {
        const disable = u.enabled;
        this.confirm.confirm({
            header: disable ? 'Disable staff user' : 'Enable staff user',
            icon: 'pi pi-exclamation-triangle',
            message: disable ? `Disable ${u.name}? They are signed out and cannot sign in until re-enabled. Their roles are kept.` : `Enable ${u.name}? They get their roles back.`,
            acceptButtonProps: { label: disable ? 'Disable' : 'Enable', severity: disable ? 'danger' : 'success' },
            rejectButtonProps: { label: 'Cancel', text: true },
            accept: async () => {
                try {
                    await this.api.setStaffStatus(u.id, disable ? 'disabled' : 'active');
                    this.toast.add({ severity: 'success', summary: disable ? 'Disabled' : 'Enabled', detail: u.name, life: 3000 });
                    await this.load();
                } catch (e) {
                    this.toast.add({ severity: 'error', summary: 'Not changed', detail: apiMessage(e), life: 6000 });
                }
            }
        });
    }

    private async run(req: () => Promise<StaffUser>, summary: string, detail: string) {
        this.busy.set(true);
        try {
            await req();
            this.dialog().visible.set(false);
            this.toast.add({ severity: 'success', summary, detail, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    private async load() {
        this.loading.set(true);
        this.error.set('');
        try {
            this.users.set(await this.api.staff());
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }
}
