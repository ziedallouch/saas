import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { IsolationMode } from '../../admin.models';

@Component({
    selector: 'app-provision-steps',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './provision-steps.html'
})
export class ProvisionSteps {
    mode = input<IsolationMode>('shared');
    steps = computed(() => this.mode() === 'shared'
        ? [
            { title: 'Tenant created', hint: 'Active, with the default roles.' },
            { title: 'Subscription started', hint: 'On the pack version you choose.' },
            { title: 'Admin invited', hint: 'Keycloak asks them to verify the email and set a password. An existing account is reused.' }
        ]
        : [
            { title: 'Tenant created', hint: "'Database pending': its users cannot sign in yet." },
            { title: 'Subscription started', hint: 'On the pack version you choose.' },
            { title: 'Database built', hint: 'By the provisioning command (npm run tenant:provision-dbs); the tenant then turns Active.' },
            { title: 'Admin invited', hint: 'From the tenant page, once it is Active.' }
        ]);
}
