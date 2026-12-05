import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { LeaveBalance } from '../../hr.models';

@Component({
    selector: 'app-leave-balances',
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @if (balances().length) {
            <div class="grid grid-cols-12 gap-4 mb-4">
                @for (b of balances(); track b.leaveTypeId) {
                    <div class="col-span-12 sm:col-span-6 xl:col-span-3">
                        <div class="card mb-0">
                            <div class="text-muted-color font-medium mb-2">{{ b.leaveTypeName }} {{ b.year }}</div>
                            <div class="text-surface-900 dark:text-surface-0 font-semibold text-3xl">{{ b.remaining }} <span class="text-base font-normal text-muted-color">of {{ b.allowance }} days left</span></div>
                            <div class="text-muted-color text-sm mt-2">{{ b.taken }} taken · {{ b.pending }} pending</div>
                        </div>
                    </div>
                }
            </div>
        }
    `
})
export class LeaveBalances {
    balances = input.required<LeaveBalance[]>();
}
