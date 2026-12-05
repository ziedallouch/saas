import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SkeletonModule } from 'primeng/skeleton';
import { TagModule } from 'primeng/tag';
import { STATUS_LABEL, STATUS_SEVERITY, Tenant } from '../../admin/admin.models';

@Component({
    selector: 'app-newest-tenants',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, RouterLink, SkeletonModule, TagModule],
    templateUrl: './newest-tenants.html'
})
export class NewestTenants {
    tenants = input<Tenant[]>([]);
    loading = input(false);
    label = STATUS_LABEL;
    severity = STATUS_SEVERITY;
}
