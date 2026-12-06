import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { PatternAssignment, WorkPattern } from '../../hr.models';

/** An employee's pattern history, and a new pattern from a date. Confirmed weeks keep what they had. */
@Component({
    selector: 'app-planning-assign-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule, SelectModule],
    template: `
        <p-dialog [(visible)]="visible" [style]="{ width: '480px' }" [breakpoints]="{ '640px': '95vw' }" [modal]="true" [header]="'Pattern — ' + name">
            <ng-template #content>
                <div class="flex flex-col gap-4">
                    <ul class="list-none p-0 m-0">
                        @for (a of assignments(); track a.id) {
                            <li class="flex items-center justify-between py-1">
                                <span>From {{ a.startDate }}: <b>{{ a.patternName ?? 'Nothing planned' }}</b></span>
                                <p-button icon="pi pi-trash" severity="danger" [text]="true" [disabled]="busy()" (onClick)="remove.emit(a)" [ariaLabel]="'Remove the assignment from ' + a.startDate" />
                            </li>
                        } @empty { <li class="text-muted-color">No pattern assigned yet.</li> }
                    </ul>
                    <div class="grid grid-cols-2 gap-2">
                        <div>
                            <label for="pl-pattern" class="block font-bold mb-2">Pattern</label>
                            <p-select [(ngModel)]="patternId" inputId="pl-pattern" [options]="patterns()" optionLabel="name" optionValue="id"
                                [showClear]="true" placeholder="Nothing planned" appendTo="body" fluid />
                        </div>
                        <div>
                            <label for="pl-from" class="block font-bold mb-2">From</label>
                            <input pInputText type="date" id="pl-from" [(ngModel)]="startDate" fluid />
                        </div>
                    </div>
                </div>
            </ng-template>
            <ng-template #footer>
                <p-button label="Close" icon="pi pi-times" text (onClick)="visible.set(false)" />
                <p-button label="Assign" icon="pi pi-check" [disabled]="busy() || !startDate" (onClick)="save.emit({ patternId: patternId ?? null, startDate })" />
            </ng-template>
        </p-dialog>
    `
})
export class PlanningAssignDialog {
    private cdr = inject(ChangeDetectorRef);
    patterns = input<WorkPattern[]>([]);
    assignments = input<PatternAssignment[]>([]);
    busy = input(false);
    visible = model(false);
    save = output<{ patternId: string | null; startDate: string }>();
    remove = output<PatternAssignment>();

    name = '';
    patternId: string | null = null;
    startDate = '';

    open(name: string, startDate: string) {
        this.name = name;
        this.patternId = null;
        this.startDate = startDate;
        this.visible.set(true);
        this.cdr.markForCheck();
    }
}
