import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { Provisioned as ProvisionResult } from '../../admin.models';

// Shown after a tenant is created: what happened to the admin account, and where to go next.
@Component({
    selector: 'app-provisioned',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [RouterLink, ButtonModule],
    templateUrl: './provisioned.html'
})
export class Provisioned {
    result = input.required<ProvisionResult>();
    again = output();
}
