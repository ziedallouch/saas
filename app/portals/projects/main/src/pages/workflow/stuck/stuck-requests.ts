import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, OnInit, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { TableModule } from 'primeng/table';
import { apiMessage } from '@/api/api-message';
import { WorkflowApi } from '../workflow-api';
import { StuckItem } from '../workflow.models';
import { Recovery, RecoverDialog } from './recover-dialog/recover-dialog';

// In-progress requests nobody can move (no eligible approver left). The tenant admin returns, moves or cancels
// them. Loads its own data: it is a tab of the Workflows page (whose toast it uses).
@Component({
    selector: 'app-stuck-requests',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, RouterLink, ButtonModule, MessageModule, TableModule, RecoverDialog],
    templateUrl: './stuck-requests.html'
})
export class StuckRequests implements OnInit {
    private api = inject(WorkflowApi);
    private toast = inject(MessageService);
    dialog = viewChild.required(RecoverDialog);

    items = signal<StuckItem[]>([]);
    loading = signal(true);
    busy = signal(false);
    error = signal('');

    ngOnInit() {
        return this.load();
    }

    async recover(r: Recovery) {
        this.busy.set(true);
        try {
            const id = r.item.requestId;
            if (r.action === 'move') await this.api.moveStuck(id, r.level!, r.comment);
            else if (r.action === 'return') await this.api.returnStuck(id, r.comment);
            else await this.api.cancelStuck(id, r.comment);
            this.dialog().visible.set(false);
            this.toast.add({ severity: 'success', summary: 'Request recovered', detail: r.item.title, life: 3000 });
            await this.load();
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not done', detail: apiMessage(e), life: 6000 });
            // 409: it moved meanwhile, or the chosen level has nobody either; show the fresh list.
            if (e instanceof HttpErrorResponse && e.status === 409) {
                this.dialog().visible.set(false);
                await this.load();
            }
        } finally {
            this.busy.set(false);
        }
    }

    private async load() {
        this.loading.set(true);
        this.error.set('');
        try {
            this.items.set(await this.api.stuck());
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }
}
