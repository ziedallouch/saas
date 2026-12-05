import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
    selector: 'app-provision-steps',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './provision-steps.html'
})
export class ProvisionSteps {
    steps = [
        { title: 'Tenant created', hint: 'Active, with the default roles.' },
        { title: 'Subscription started', hint: 'On the pack version you choose.' },
        { title: 'Admin invited', hint: 'Keycloak asks them to verify the email and set a password. An existing account is reused.' }
    ];
}
