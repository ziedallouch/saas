import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputTextModule } from 'primeng/inputtext';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { ToolbarModule } from 'primeng/toolbar';
import { SCOPES, UserRow } from '../../admin.models';

/** Toolbar and user table. The signed-in admin gets no enable/disable button on their own row. */
@Component({
    selector: 'app-user-table',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ButtonModule, IconFieldModule, InputIconModule, InputTextModule, TableModule, TagModule, ToolbarModule],
    templateUrl: './user-table.html'
})
export class UserTable {
    rows = input.required<UserRow[]>();
    loading = input(false);
    /** Loading failed: the page shows the error, so no "No users yet." row. */
    failed = input(false);
    /** The signed-in user's id. */
    me = input.required<string>();

    create = output<void>();
    editRoles = output<UserRow>();
    toggleStatus = output<UserRow>();

    protected readonly scopeLabels = Object.fromEntries(SCOPES.map((s) => [s.value, s.label])) as Record<string, string>;
}
