import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputTextModule } from 'primeng/inputtext';
import { TableModule } from 'primeng/table';
import { DepartmentRow } from '../../hr.models';

@Component({
    selector: 'app-department-table',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ButtonModule, IconFieldModule, InputIconModule, InputTextModule, TableModule],
    templateUrl: './department-table.html'
})
export class DepartmentTable {
    rows = input<DepartmentRow[]>([]);
    loading = input(false);
    canWrite = input(false);
    edit = output<DepartmentRow>();
    remove = output<DepartmentRow>();
}
