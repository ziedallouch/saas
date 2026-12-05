import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { TextareaModule } from 'primeng/textarea';
import { LeaveDecision, LeaveRequest } from '../../hr.models';

@Component({
    selector: 'app-leave-decision-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, TextareaModule],
    template: `
        <p-dialog [(visible)]="visible" [style]="{ width: '450px' }" [breakpoints]="{ '640px': '95vw' }"
            [header]="(decision === 'approve' ? 'Approve' : 'Reject') + ' — ' + (deciding?.employeeName ?? '')" [modal]="true">
            <ng-template #content>
                @if (deciding) {
                    <p class="mt-0">{{ deciding.leaveTypeName }}, {{ deciding.startDate }} to {{ deciding.endDate }} ({{ deciding.days }} days).</p>
                }
                <label for="lv-note" class="block font-bold mb-2">Note <span class="font-normal text-muted-color text-sm">(optional, shown to the employee)</span></label>
                <textarea pTextarea id="lv-note" [(ngModel)]="note" rows="3" fluid maxlength="1000"></textarea>
            </ng-template>
            <ng-template #footer>
                <p-button label="Back" icon="pi pi-times" text (onClick)="visible.set(false)" />
                <p-button [label]="decision === 'approve' ? 'Approve' : 'Reject'" [icon]="decision === 'approve' ? 'pi pi-check' : 'pi pi-times'"
                    [severity]="decision === 'approve' ? 'success' : 'danger'" [disabled]="busy()" (onClick)="submit()" />
            </ng-template>
        </p-dialog>
    `
})
export class LeaveDecisionDialog {
    private cdr = inject(ChangeDetectorRef);
    busy = input(false);
    visible = model(false);
    save = output<{ request: LeaveRequest; decision: LeaveDecision; note?: string }>();

    decision: LeaveDecision = 'approve';
    deciding: LeaveRequest | null = null;
    note = '';

    open(request: LeaveRequest, decision: LeaveDecision) {
        this.deciding = request;
        this.decision = decision;
        this.note = '';
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit() {
        if (this.deciding) this.save.emit({ request: this.deciding, decision: this.decision, note: this.note.trim() || undefined });
    }
}
