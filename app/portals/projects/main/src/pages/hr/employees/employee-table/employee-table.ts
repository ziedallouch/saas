import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputTextModule } from 'primeng/inputtext';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { ToolbarModule } from 'primeng/toolbar';
import { EmployeeRow } from '../../hr.models';

/** Toolbar and staff directory table. */
@Component({
    selector: 'app-employee-table',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ButtonModule, IconFieldModule, InputIconModule, InputTextModule, TableModule, TagModule, ToolbarModule],
    templateUrl: './employee-table.html'
})
export class EmployeeTable {
    rows = input.required<EmployeeRow[]>();
    loading = input(false);
    canWrite = input(false);

    create = output<void>();
    edit = output<EmployeeRow>();
    showContracts = output<EmployeeRow>();

    cols = [
        { field: 'name', header: 'Name' }, { field: 'email', header: 'Email' }, { field: 'jobTitle', header: 'Job title' },
        { field: 'department', header: 'Department' }, { field: 'manager', header: 'Manager' }, { field: 'hireDate', header: 'Hired' },
        { field: 'status', header: 'Status' }
    ];
}
