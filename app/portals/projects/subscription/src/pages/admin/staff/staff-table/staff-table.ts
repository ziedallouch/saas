import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputTextModule } from 'primeng/inputtext';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { roleLabel, StaffUser } from '../../admin.models';

export interface StaffRow extends StaffUser { name: string; rolesText: string }

@Component({
    selector: 'app-staff-table',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ButtonModule, IconFieldModule, InputIconModule, InputTextModule, TableModule, TagModule],
    templateUrl: './staff-table.html'
})
export class StaffTable {
    rows = input<StaffRow[]>([]);
    loading = input(false);
    me = input('');
    create = output();
    editRoles = output<StaffRow>();
    toggleStatus = output<StaffRow>();
    roleLabel = roleLabel;
}
