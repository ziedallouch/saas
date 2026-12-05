import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { SelectModule } from 'primeng/select';
import { Role, Scope, SCOPES, UserRow } from '../../admin.models';

type RoleRow = { roleId: string | null; scope: Scope };

/** Edits one user's role assignments; emits the full list once every row has a role. */
@Component({
    selector: 'app-user-roles-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, SelectModule],
    templateUrl: './user-roles-dialog.html'
})
export class UserRolesDialog {
    private cdr = inject(ChangeDetectorRef);
    roles = input<Role[]>([]);
    busy = input(false);
    visible = model(false);
    save = output<{ user: UserRow; roles: { roleId: string; scope: Scope }[] }>();

    scopes = SCOPES;
    user: UserRow | null = null;
    submitted = false;
    assignments: RoleRow[] = [];

    hasEmptyRow = () => this.assignments.some((a) => !a.roleId);

    /** A role may be picked once: other rows' choices are left out of this row's list. */
    roleOptions(row: RoleRow) {
        const taken = new Set(this.assignments.filter((a) => a !== row).map((a) => a.roleId));
        return this.roles().filter((r) => !taken.has(r.id));
    }

    open(u: UserRow) {
        this.user = u;
        this.submitted = false;
        this.assignments = u.roles.map((r) => ({ roleId: r.roleId, scope: r.scope }));
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit() {
        this.submitted = true;
        if (!this.user || this.hasEmptyRow()) return;
        this.save.emit({ user: this.user, roles: this.assignments.map((a) => ({ roleId: a.roleId!, scope: a.scope })) });
    }
}
