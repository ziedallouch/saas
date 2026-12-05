import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TagModule } from 'primeng/tag';
import { STATUS_LABEL, STATUS_SEVERITY, Tenant } from '../../admin.models';

@Component({
    selector: 'app-tenant-header',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, TagModule],
    templateUrl: './tenant-header.html'
})
export class TenantHeader {
    tenant = input.required<Tenant>();
    copy = output();
    label = STATUS_LABEL;
    severity = STATUS_SEVERITY;
}
