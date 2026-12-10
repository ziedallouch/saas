import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { TextareaModule } from 'primeng/textarea';
import { WorkflowChoice } from '../workflow.models';

export interface Decision { requestId: string; revision: number; state: string; comment: string | null }
export interface Deciding { requestId: string; revision: number; title: string; summary: string; choices: WorkflowChoice[] }

/** One button per state the caller may choose; a state that requires a comment stays disabled until there is one. */
@Component({
    selector: 'app-decision-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, TextareaModule],
    template: `
        <p-dialog [(visible)]="visible" [style]="{ width: '450px' }" [breakpoints]="{ '640px': '95vw' }" [header]="'Decide — ' + (deciding?.title ?? '')" [modal]="true">
            <ng-template #content>
                <p class="mt-0">{{ deciding?.summary }}</p>
                <label for="wf-comment" class="block font-bold mb-2">Comment <span class="font-normal text-muted-color text-sm">(required for some choices)</span></label>
                <textarea pTextarea id="wf-comment" [(ngModel)]="comment" rows="3" fluid maxlength="2000"></textarea>
            </ng-template>
            <ng-template #footer>
                <p-button label="Back" icon="pi pi-times" text (onClick)="visible.set(false)" />
                @for (c of deciding?.choices; track c.key) {
                    <p-button [label]="c.name" [disabled]="busy() || (c.comment === 'required' && !comment.trim())" (onClick)="submit(c.key)" />
                }
            </ng-template>
        </p-dialog>
    `
})
export class DecisionDialog {
    private cdr = inject(ChangeDetectorRef);
    busy = input(false);
    visible = model(false);
    save = output<Decision>();

    deciding: Deciding | null = null;
    comment = '';

    open(d: Deciding) {
        this.deciding = d;
        this.comment = '';
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit(state: string) {
        const d = this.deciding;
        if (d) this.save.emit({ requestId: d.requestId, revision: d.revision, state, comment: this.comment.trim() || null });
    }
}
