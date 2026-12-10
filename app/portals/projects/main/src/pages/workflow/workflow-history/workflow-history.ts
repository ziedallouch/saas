import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { DatePipe } from '@angular/common';
import { TimelineModule } from 'primeng/timeline';
import { WorkflowHistoryEntry } from '../workflow.models';

const ACTIONS: Record<string, string> = {
    submit: 'Submitted', resubmit: 'Resubmitted', withdraw: 'Withdrawn',
    admin_return: 'Returned by admin', admin_move: 'Moved by admin', admin_cancel: 'Cancelled by admin'
};

/** Who did what to a request, oldest first. Names come from the request's pinned version; actors are logins, shown as they come. */
@Component({
    selector: 'app-workflow-history',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, TimelineModule],
    template: `
        <p-timeline [value]="entries()" styleClass="py-2">
            <ng-template #content let-e>
                <div class="font-bold">{{ e.label }}@if (e.levelName) { <span class="font-normal text-muted-color"> · {{ e.levelName }}</span> }</div>
                <div class="text-muted-color text-sm">{{ e.actor ?? 'system' }} · {{ e.at | date: 'medium' }}</div>
                @if (e.comment) { <div class="text-sm">{{ e.comment }}</div> }
            </ng-template>
        </p-timeline>
    `
})
export class WorkflowHistory {
    history = input.required<WorkflowHistoryEntry[]>();

    entries = computed(() =>
        this.history().map((h) => ({ ...h, label: h.action === 'choose' ? h.stateName ?? h.state ?? 'Decided' : (ACTIONS[h.action] ?? h.action) }))
    );
}
