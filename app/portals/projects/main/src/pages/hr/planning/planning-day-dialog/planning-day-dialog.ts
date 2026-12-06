import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { PlannedDay, TimeRange } from '../../hr.models';
import { dayLabel, formatRanges, parseRanges } from '../planning-format';

export interface PlanningDayForm { employeeId: string; date: string; ranges: TimeRange[] | null; note: string | null }

/** Plans one day differently from the pattern, or puts it back to the pattern. */
@Component({
    selector: 'app-planning-day-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule],
    template: `
        <p-dialog [(visible)]="visible" [style]="{ width: '460px' }" [breakpoints]="{ '640px': '95vw' }" [modal]="true" [header]="header">
            <ng-template #content>
                <div class="flex flex-col gap-4">
                    @if (confirmed) { <small class="text-orange-600">This week is confirmed: your change is recorded as a manager override.</small> }
                    <div>
                        <label for="pl-ranges" class="block font-bold mb-2">Hours</label>
                        <input pInputText id="pl-ranges" [(ngModel)]="text" placeholder="08:00-12:00, 13:00-17:00" fluid />
                        <small class="text-muted-color">Local time, comma-separated. Leave empty for a day off. 22:00-06:00 runs into the next morning.</small>
                    </div>
                    <div>
                        <label for="pl-note" class="block font-bold mb-2">Note <span class="font-normal text-muted-color text-sm">(optional)</span></label>
                        <input pInputText id="pl-note" [(ngModel)]="note" maxlength="500" fluid />
                    </div>
                    @if (error) { <small class="text-red-500">{{ error }}</small> }
                </div>
            </ng-template>
            <ng-template #footer>
                @if (overridden) { <p-button label="Back to pattern" icon="pi pi-undo" severity="secondary" [text]="true" [disabled]="busy()" (onClick)="emit(null)" /> }
                <p-button label="Cancel" icon="pi pi-times" text (onClick)="visible.set(false)" />
                <p-button label="Save" icon="pi pi-check" [disabled]="busy()" (onClick)="submit()" />
            </ng-template>
        </p-dialog>
    `
})
export class PlanningDayDialog {
    private cdr = inject(ChangeDetectorRef);
    busy = input(false);
    visible = model(false);
    save = output<PlanningDayForm>();

    header = '';
    text = '';
    note = '';
    error = '';
    confirmed = false;
    overridden = false;
    private target = { employeeId: '', date: '' };

    open(employeeId: string, name: string, day: PlannedDay) {
        this.target = { employeeId, date: day.date };
        this.header = `${name} — ${dayLabel(day.date)}`;
        this.text = formatRanges(day.ranges).replace(/–/g, '-');
        this.note = day.note ?? '';
        this.confirmed = day.confirmed;
        // A confirmed day may hide an override; clearing it there puts the pattern's day back in the snapshot.
        this.overridden = day.source === 'override' || day.source === 'confirmed';
        this.error = '';
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit() {
        const ranges = parseRanges(this.text);
        if (typeof ranges === 'string') {
            this.error = ranges;
            return;
        }
        this.emit(ranges);
    }

    emit(ranges: TimeRange[] | null) {
        this.save.emit({ ...this.target, ranges, note: this.note.trim() || null });
    }
}
