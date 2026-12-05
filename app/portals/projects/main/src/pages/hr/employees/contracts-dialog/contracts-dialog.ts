import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { TableModule } from 'primeng/table';
import { Contract, CONTRACT_TYPES, ContractType, EmployeeRow } from '../../hr.models';

/** One employee's contracts, and a form to add one while they are active. The page loads and adds. */
@Component({
    selector: 'app-contracts-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule, SelectModule, TableModule],
    templateUrl: './contracts-dialog.html'
})
export class ContractsDialog {
    private cdr = inject(ChangeDetectorRef);
    employee = input<EmployeeRow | null>(null);
    contracts = input<Contract[]>([]);
    loading = input(false);
    canWrite = input(false);
    busy = input(false);
    visible = model(false);
    add = output<{ type: ContractType; startDate: string; endDate: string | null }>();

    contractTypes = CONTRACT_TYPES;
    contract: { type: ContractType; startDate: string; endDate: string } = { type: 'permanent', startDate: '', endDate: '' };

    typeLabel = (t: ContractType) => CONTRACT_TYPES.find((c) => c.value === t)?.label ?? t;

    open() {
        this.contract = { type: 'permanent', startDate: '', endDate: '' };
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit() {
        this.add.emit({ type: this.contract.type, startDate: this.contract.startDate, endDate: this.contract.endDate || null });
    }
}
