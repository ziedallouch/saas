import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { TagModule } from 'primeng/tag';
import { COMMENT, Directory, FIRES, Source, WorkflowLevel, WorkflowState } from '../../workflow.models';
import { destOf, destValue, newState } from '../graph-edit';
import { SourcePicker } from '../source-picker/source-picker';

/** One level of the workflow: name, approver sources and states. Edits come back as a new level object. */
@Component({
    selector: 'app-level-card',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, InputTextModule, SelectModule, TagModule, SourcePicker],
    templateUrl: './level-card.html'
})
export class LevelCard {
    level = model.required<WorkflowLevel>();
    index = input.required<number>();
    directory = input.required<Directory>();
    approvePermission = input('');
    /** "Goes to" choices: every level, the requester, final approved, final refused. */
    targets = input.required<{ label: string; value: string }[]>();
    canRemove = input(true);
    remove = output<void>();

    fires = FIRES;
    comments = COMMENT;
    id = computed(() => `lv${this.index()}`);
    states = computed(() => this.level().states.map((s) => ({ ...s, dest: destValue(s.to) })));

    patch(p: Partial<WorkflowLevel>) {
        this.level.set({ ...this.level(), ...p });
    }

    setSources(sources: Source[]) {
        this.patch({ sources });
    }

    setState(key: string, p: Partial<WorkflowState>) {
        this.patch({ states: this.level().states.map((s) => (s.key === key ? { ...s, ...p } : s)) });
    }

    setDest(key: string, value: string) {
        this.setState(key, { to: destOf(value) });
    }

    addState() {
        const states = this.level().states;
        this.patch({ states: [...states, newState('New state', { kind: 'refused' }, states.map((s) => s.key))] });
    }

    removeState(key: string) {
        this.patch({ states: this.level().states.filter((s) => s.key !== key) });
    }
}
