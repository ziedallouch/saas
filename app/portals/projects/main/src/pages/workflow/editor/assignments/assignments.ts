import { ChangeDetectionStrategy, Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MessageService } from 'primeng/api';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { TableModule } from 'primeng/table';
import { apiMessage } from '@/api/api-message';
import { WorkflowApi } from '../../workflow-api';
import { Assignment, DefinitionView, Directory, DocumentTypeView } from '../../workflow.models';

type Dept = Directory['departments'][number];

// Which workflow each department uses, per document type. A department without one inherits its parent's,
// up to the whole-company row. Loads its own data: it is a tab of the Workflows page (whose toast it uses).
@Component({
    selector: 'app-workflow-assignments',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, MessageModule, SelectModule, TableModule],
    templateUrl: './assignments.html'
})
export class Assignments implements OnInit {
    private api = inject(WorkflowApi);
    private toast = inject(MessageService);
    types = input.required<DocumentTypeView[]>();
    definitions = input.required<DefinitionView[]>();

    type = signal('');
    departments = signal<Dept[]>([]);
    assigned = signal<Assignment[]>([]);

    /** Published workflows of the type; only those can be assigned. */
    options = computed(() => this.definitions().filter((d) => d.documentType === this.type() && d.latest).map((d) => ({ label: d.name, value: d.id })));
    inheritOptions = computed(() => [{ label: 'Inherit', value: null }, ...this.options()]);
    /** Whole company first, then the department tree depth-first; depth drives the indent. */
    rows = computed(() => {
        const by = new Map(this.assigned().map((a) => [a.departmentId, a.definitionId]));
        const depts = this.departments();
        const out: { id: string | null; name: string; depth: number; value: string | null }[] = [{ id: null, name: 'Whole company', depth: 0, value: by.get(null) ?? null }];
        const known = new Set(depts.map((d) => d.id));
        const walk = (parent: string | null, depth: number) => {
            for (const d of depts.filter((x) => (x.parentId && known.has(x.parentId) ? x.parentId : null) === parent).sort((a, b) => a.name.localeCompare(b.name))) {
                out.push({ id: d.id, name: d.name, depth, value: by.get(d.id) ?? null });
                walk(d.id, depth + 1);
            }
        };
        walk(null, 1);
        return out;
    });

    loading = signal(true);
    error = signal('');

    async ngOnInit() {
        this.type.set(this.types()[0]?.code ?? '');
        try {
            this.departments.set((await this.api.directory()).departments);
            await this.load();
        } catch (e) {
            this.error.set(apiMessage(e));
        } finally {
            this.loading.set(false);
        }
    }

    async setType(code: string) {
        this.type.set(code);
        await this.load().catch((e) => this.error.set(apiMessage(e)));
    }

    async assign(departmentId: string | null, definitionId: string | null) {
        try {
            this.assigned.set(await this.api.assign({ documentType: this.type(), departmentId, definitionId }));
            this.toast.add({ severity: 'success', summary: 'Assignment saved', life: 3000 });
        } catch (e) {
            this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
            // Fresh row objects make p-table rebuild the dropdowns from the server's values.
            await this.load().catch(() => undefined);
        }
    }

    private async load() {
        this.error.set('');
        this.assigned.set(this.type() ? await this.api.assignments(this.type()) : []);
    }
}
