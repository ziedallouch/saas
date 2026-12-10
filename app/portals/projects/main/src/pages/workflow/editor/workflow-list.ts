import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { TableModule } from 'primeng/table';
import { TabsModule } from 'primeng/tabs';
import { TagModule } from 'primeng/tag';
import { ToastModule } from 'primeng/toast';
import { ToolbarModule } from 'primeng/toolbar';
import { apiMessage } from '@/api/api-message';
import { StuckRequests } from '../stuck/stuck-requests';
import { WorkflowApi } from '../workflow-api';
import { DefinitionView, DocumentTypeView } from '../workflow.models';
import { Assignments } from './assignments/assignments';
import { NewWorkflow, NewWorkflowDialog } from './new-workflow-dialog/new-workflow-dialog';

// Admin → Workflows: the tenant's workflows per document type, which department uses which, and stuck requests.
@Component({
    selector: 'app-workflow-list',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [RouterLink, ButtonModule, MessageModule, TableModule, TabsModule, TagModule, ToastModule, ToolbarModule, Assignments, NewWorkflowDialog, StuckRequests],
    providers: [MessageService],
    templateUrl: './workflow-list.html'
})
export class WorkflowList implements OnInit {
    private api = inject(WorkflowApi);
    private toast = inject(MessageService);
    private router = inject(Router);
    dialog = viewChild.required(NewWorkflowDialog);

    defs = signal<DefinitionView[]>([]);
    types = signal<DocumentTypeView[]>([]);
    rows = computed(() => {
        const names = new Map(this.types().map((t) => [t.code, t.name]));
        return this.defs().map((d) => ({ ...d, typeName: names.get(d.documentType) ?? d.documentType }));
    });

    loading = signal(true);
    busy = signal(false);
    error = signal('');

    async ngOnInit() {
        try {
            const [defs, types] = await Promise.all([this.api.definitions(), this.api.types()]);
            this.defs.set(defs);
            this.types.set(types);
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }

    /** A new workflow starts as a copy of the type's Default, then opens in the editor. */
    async create(n: NewWorkflow) {
        const ofType = this.defs().filter((d) => d.documentType === n.documentType);
        const base = ofType.find((d) => d.name === 'Default') ?? ofType[0];
        const graph = base?.latest?.graph ?? base?.draft;
        if (!graph) return this.toast.add({ severity: 'error', summary: 'Not created', detail: 'No workflow of this type to start from.', life: 6000 });
        this.busy.set(true);
        try {
            const { id } = await this.api.createDefinition({ documentType: n.documentType, name: n.name.trim(), graph });
            this.dialog().visible.set(false);
            await this.router.navigate(['/admin/workflows', id]);
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not created', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }
}
