import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { SelectModule } from 'primeng/select';
import { PackOption } from '../../admin.models';

// Picks a published pack version; the page saves it and clears target on success.
@Component({
    selector: 'app-pack-assign',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, SelectModule],
    templateUrl: './pack-assign.html'
})
export class PackAssign {
    versions = input<PackOption[]>([]);
    hasSub = input(false);
    canChange = input(false);
    busy = input(false);
    target = model<string | null>(null);
    assign = output<string>();
}
