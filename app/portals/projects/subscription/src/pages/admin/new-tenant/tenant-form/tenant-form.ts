import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectButtonModule } from 'primeng/selectbutton';
import { SelectModule } from 'primeng/select';
import { IsolationMode, PackOption } from '../../admin.models';

export interface NewTenantInput { name: string; packVersionId: string | null; adminEmail?: string; isolationMode: IsolationMode }

// The signup form; the page provisions. It is rebuilt (so emptied) after each success.
@Component({
    selector: 'app-tenant-form',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, InputTextModule, MessageModule, SelectModule, SelectButtonModule],
    templateUrl: './tenant-form.html'
})
export class TenantForm {
    versions = input<PackOption[]>([]);
    loadingPacks = input(false);
    busy = input(false);
    error = input('');
    create = output<NewTenantInput>();

    name = '';
    packVersionId: string | null = null;
    adminEmail = '';
    isolationMode = model<IsolationMode>('shared');
    modes = [{ label: 'Shared', value: 'shared' }, { label: 'Dedicated', value: 'dedicated' }];

    submit() {
        // A dedicated tenant's admin is created from its page once its database exists.
        const adminEmail = this.isolationMode() === 'shared' ? this.adminEmail.trim() : undefined;
        this.create.emit({ name: this.name.trim(), packVersionId: this.packVersionId, adminEmail, isolationMode: this.isolationMode() });
    }
}
