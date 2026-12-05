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
import { apiMessage } from '../../hr/hr-api';
import { AdminApi } from '../admin-api';
import { CatalogModule, Role } from '../admin.models';

// Roles: system roles (module defaults) are read-only, custom ones are composed from permissions.
// No endpoint lists permissions: the pickable ones are those the existing roles carry, and the system
// roles carry every permission a module manifest declares. Grouped by module code, named from /catalog.
@Component({
    selector: 'app-admin-roles',
    imports: [FormsModule, ButtonModule, CheckboxModule, ConfirmDialogModule, DialogModule, InputTextModule, MessageModule, TableModule, TagModule, ToastModule, ToolbarModule],
    providers: [MessageService, ConfirmationService],
    templateUrl: './roles.html'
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
