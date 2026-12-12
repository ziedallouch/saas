import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { Provisioned } from '../../admin.models';

// Creates (or re-attaches) the tenant's admin user; the page calls the API and passes the result back.
@Component({
    selector: 'app-admin-user',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, InputTextModule],
    templateUrl: './admin-user.html'
})
export class AdminUser {
    busy = input(false);
    created = input<Provisioned['admin']>(null);
    email = model('');
    create = output<string>();
}
