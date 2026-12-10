import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { SelectModule } from 'primeng/select';
import { TextareaModule } from 'primeng/textarea';
import { StuckItem } from '../../workflow.models';

export type RecoverAction = 'return' | 'move' | 'cancel';
export interface Recovery { item: StuckItem; action: RecoverAction; level: string | null; comment: string }

const TITLES: Record<RecoverAction, string> = { return: 'Return to the requester', move: 'Move to another level', cancel: 'Cancel the request' };

/** Return, move or cancel one stuck request; a comment is always required. */
@Component({
    selector: 'app-recover-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, SelectModule, TextareaModule],
    template: `
        <p-dialog [(visible)]="visible" [style]="{ width: '450px' }" [breakpoints]="{ '640px': '95vw' }" [header]="title" [modal]="true">
            <ng-template #content>
                <p class="mt-0">{{ item?.title }} — stuck at {{ item?.level?.name ?? 'the requester' }}.</p>
                @if (action === 'move') {
                    <label for="wf-move-level" class="block font-bold mb-2">Level</label>
                    <p-select inputId="wf-move-level" [options]="levels" optionLabel="name" optionValue="key" [(ngModel)]="level" fluid appendTo="body" class="mb-4" />
                }
                <label for="wf-recover-comment" class="block font-bold mb-2">Comment *</label>
                <textarea pTextarea id="wf-recover-comment" [(ngModel)]="comment" rows="3" fluid maxlength="2000" required></textarea>
            </ng-template>
            <ng-template #footer>
                <p-button label="Back" icon="pi pi-times" text (onClick)="visible.set(false)" />
                <p-button [label]="title" [severity]="action === 'cancel' ? 'danger' : 'primary'" [disabled]="busy() || !comment.trim() || (action === 'move' && !level)" (onClick)="submit()" />
            </ng-template>
        </p-dialog>
    `
})
export class RecoverDialog {
    private cdr = inject(ChangeDetectorRef);
    busy = input(false);
    visible = model(false);
    save = output<Recovery>();

    item: StuckItem | null = null;
    action: RecoverAction = 'return';
    title = '';
    /** Where it may go: the pinned levels but the one it is stuck at. */
    levels: StuckItem['levels'] = [];
    level: string | null = null;
    comment = '';

    open(item: StuckItem, action: RecoverAction) {
        Object.assign(this, { item, action, title: TITLES[action], level: null, comment: '', levels: item.levels.filter((l) => l.key !== item.level?.key) });
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit() {
        if (this.item) this.save.emit({ item: this.item, action: this.action, level: this.level, comment: this.comment.trim() });
    }
}
