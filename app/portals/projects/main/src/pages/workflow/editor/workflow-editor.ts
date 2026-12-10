import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { TagModule } from 'primeng/tag';
import { ToastModule } from 'primeng/toast';
import { apiMessage } from '@/api/api-message';
import { WorkflowApi } from '../workflow-api';
import { DefinitionView, Destination, Directory, Graph, WorkflowLevel, WorkflowSettings } from '../workflow.models';
import { newLevel } from './graph-edit';
import { LevelCard } from './level-card/level-card';
import { SettingsPanel } from './settings-panel/settings-panel';

// The workflow editor: a form over the draft (or, with no draft, the latest published graph). Publishing
// validates on the server, which answers 400 with its messages joined by '; '.
@Component({
    selector: 'app-workflow-editor',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [RouterLink, ButtonModule, MessageModule, TagModule, ToastModule, LevelCard, SettingsPanel],
    providers: [MessageService],
    templateUrl: './workflow-editor.html'
})
export class WorkflowEditor implements OnInit {
    private api = inject(WorkflowApi);
    private toast = inject(MessageService);
    private id = inject(ActivatedRoute).snapshot.paramMap.get('id')!;

    def = signal<DefinitionView | null>(null);
    typeName = signal('');
    approvePermission = signal('');
    directory = signal<Directory>({ employees: [], departments: [], roles: [] });
    graph = signal<Graph | null>(null);
    /** Publish validation messages, one per line. */
    problems = signal<string[]>([]);

    targets = computed(() => [
        ...(this.graph()?.levels ?? []).map((l, i) => ({ label: `Level ${i + 1}: ${l.name}`, value: `level:${l.key}` })),
        { label: 'Back to the requester', value: 'requester' },
        { label: 'Final: approved', value: 'approved' },
        { label: 'Final: refused', value: 'refused' }
    ]);

    loading = signal(true);
    busy = signal(false);
    error = signal('');

    async ngOnInit() {
        await this.load();
        this.loading.set(false);
    }

    setLevel(i: number, level: WorkflowLevel) {
        this.edit((g) => ({ ...g, levels: g.levels.map((l, j) => (j === i ? level : l)) }));
    }

    /** Lines into the removed level follow its pass state instead (or go to the requester if that looped back to it),
     *  so no "goes to" is left blank and a later level reusing the key cannot capture them. */
    removeLevel(i: number) {
        this.edit((g) => {
            const gone = g.levels[i];
            const pass = gone.states[0]?.to;
            const to: Destination = pass && !(pass.kind === 'level' && pass.level === gone.key) ? pass : { kind: 'requester' };
            const levels = g.levels
                .filter((_, j) => j !== i)
                .map((l) => ({ ...l, states: l.states.map((s) => (s.to.kind === 'level' && s.to.level === gone.key ? { ...s, to } : s)) }));
            return { ...g, levels };
        });
    }

    /** Spec default: the previous last level's pass state now leads to the new level instead of final approval. */
    addLevel() {
        this.edit((g) => {
            const added = newLevel(`Level ${g.levels.length + 1}`, g.levels.map((l) => l.key));
            const last = g.levels.length - 1;
            const levels = g.levels.map((l, i) =>
                i === last && l.states[0]?.to.kind === 'approved'
                    ? { ...l, states: [{ ...l.states[0], to: { kind: 'level' as const, level: added.key } }, ...l.states.slice(1)] }
                    : l
            );
            return { ...g, levels: [...levels, added] };
        });
    }

    setSettings(settings: WorkflowSettings) {
        this.edit((g) => ({ ...g, settings }));
    }

    save() {
        return this.run(async (g) => {
            await this.api.saveDraft(this.id, g);
            this.def.update((d) => d && { ...d, draft: g });
            this.toast.add({ severity: 'success', summary: 'Draft saved', life: 3000 });
        });
    }

    /** Saves first, so what is published is what is on screen. */
    publish() {
        return this.run(async (g) => {
            await this.api.saveDraft(this.id, g);
            const v = await this.api.publish(this.id);
            this.toast.add({ severity: 'success', summary: `Version ${v.number} published`, detail: 'New requests use it; requests in flight keep theirs.', life: 5000 });
            await this.load();
        });
    }

    private edit(fn: (g: Graph) => Graph) {
        const g = this.graph();
        if (g) this.graph.set(fn(g));
    }

    private async run(fn: (g: Graph) => Promise<void>) {
        const g = this.graph();
        if (!g) return;
        this.busy.set(true);
        this.problems.set([]);
        try {
            await fn(g);
        } catch (e) {
            if (e instanceof HttpErrorResponse && e.status === 400) this.problems.set(apiMessage(e).split('; '));
            else this.toast.add({ severity: 'error', summary: 'Not saved', detail: apiMessage(e), life: 6000 });
        } finally {
            this.busy.set(false);
        }
    }

    /** Leaves the form in place on a reload (after publish), so the page does not jump. */
    private async load() {
        this.error.set('');
        try {
            const [defs, directory, types] = await Promise.all([this.api.definitions(), this.api.directory(), this.api.types()]);
            const d = defs.find((x) => x.id === this.id);
            if (!d) throw new Error('This workflow does not exist.');
            this.def.set(d);
            const type = types.find((t) => t.code === d.documentType);
            this.typeName.set(type?.name ?? d.documentType);
            this.approvePermission.set(type?.approvePermission ?? '');
            this.directory.set(directory);
            this.graph.set(d.draft ?? d.latest?.graph ?? null);
        } catch (e) {
            this.error.set(e instanceof HttpErrorResponse ? apiMessage(e) : String((e as Error).message ?? e));
        }
    }
}
