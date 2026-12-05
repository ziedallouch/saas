import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { PackOption } from '../../admin.models';

export interface NewTenantInput { name: string; packVersionId: string | null; adminEmail: string }

// The signup form; the page provisions. It is rebuilt (so emptied) after each success.
@Component({
    selector: 'app-tenant-form',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, InputTextModule, MessageModule, SelectModule],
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

    submit() {
        this.create.emit({ name: this.name.trim(), packVersionId: this.packVersionId, adminEmail: this.adminEmail.trim() });
    }
}
