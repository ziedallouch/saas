import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { ToolbarModule } from 'primeng/toolbar';
import { Role } from '../../admin.models';

/** Toolbar and role table. System roles open read-only and cannot be deleted. */
@Component({
    selector: 'app-role-table',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ButtonModule, TableModule, TagModule, ToolbarModule],
    templateUrl: './role-table.html'
})
export class RoleTable {
    roles = input.required<Role[]>();
    loading = input(false);

    create = output<void>();
    show = output<Role>();
    remove = output<Role>();
}
