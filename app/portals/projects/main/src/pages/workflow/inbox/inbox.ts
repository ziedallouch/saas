import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { TableModule } from 'primeng/table';
import { apiMessage } from '@/api/api-message';
import { WorkflowApi } from '../workflow-api';
import { InboxItem } from '../workflow.models';

// My approvals: what waits for the caller's decision, across modules. Each row links to its document, where
// the decision is taken (shortcut: no decide-from-here; it needs the document's workflow status, which the inbox does not carry).
@Component({
    selector: 'app-workflow-inbox',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, RouterLink, IconFieldModule, InputIconModule, InputTextModule, MessageModule, TableModule],
    templateUrl: './inbox.html'
})
export class Inbox implements OnInit {
    private api = inject(WorkflowApi);

    /** Document pages that list several views (leave) open on the one to decide; others ignore it. */
    decideView = { view: 'decide' };
    items = signal<InboxItem[]>([]);
    loading = signal(true);
    error = signal('');

    async ngOnInit() {
        try {
            this.items.set(await this.api.inbox());
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }
}
