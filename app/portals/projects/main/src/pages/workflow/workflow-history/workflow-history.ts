import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { DatePipe } from '@angular/common';
import { TimelineModule } from 'primeng/timeline';
import { WorkflowChoice, WorkflowHistoryEntry } from '../workflow.models';

const ACTIONS: Record<string, string> = {
    submit: 'Submitted', resubmit: 'Resubmitted', withdraw: 'Withdrawn',
    admin_return: 'Returned by admin', admin_move: 'Moved by admin', admin_cancel: 'Cancelled by admin'
};

/** Who did what to a request, oldest first. Actors are logins, shown as they come. */
@Component({
    selector: 'app-workflow-history',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, TimelineModule],
    template: `
        <p-timeline [value]="entries()" styleClass="py-2">
            <ng-template #content let-e>
                <div class="font-bold">{{ e.label }}</div>
                <div class="text-muted-color text-sm">{{ e.actor ?? 'system' }} · {{ e.at | date: 'medium' }}</div>
                @if (e.comment) { <div class="text-sm">{{ e.comment }}</div> }
            </ng-template>
        </p-timeline>
    `
})
export class WorkflowHistory {
    history = input.required<WorkflowHistoryEntry[]>();
    /** Names for the current level's states; older entries fall back to the state key. */
    choices = input<WorkflowChoice[]>([]);

    entries = computed(() => {
        const names = new Map(this.choices().map((c) => [c.key, c.name]));
        return this.history().map((h) => ({
            ...h, label: h.action === 'choose' ? (h.state && (names.get(h.state) ?? h.state)) || 'Decided' : (ACTIONS[h.action] ?? h.action)
        }));
    });
}
