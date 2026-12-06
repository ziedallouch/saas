import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { TimeRange, WorkPattern } from '../../hr.models';
import { formatRanges, parseRanges, WEEKDAYS } from '../planning-format';

export interface PatternForm { id?: string; name: string; week: TimeRange[][] }

/** Company-wide weekly patterns: a list, and a form with one hours field per weekday. */
@Component({
    selector: 'app-planning-patterns-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule],
    template: `
        <p-dialog [(visible)]="visible" [style]="{ width: '560px' }" [breakpoints]="{ '640px': '95vw' }" header="Work patterns" [modal]="true">
            <ng-template #content>
                <ul class="list-none p-0 m-0 mb-4">
                    @for (p of patterns(); track p.id) {
                        <li class="flex items-center justify-between py-1">
                            <span>{{ p.name }}</span>
                            <span>
                                <p-button icon="pi pi-pencil" [text]="true" (onClick)="edit(p)" [ariaLabel]="'Edit ' + p.name" />
                                <p-button icon="pi pi-trash" severity="danger" [text]="true" [disabled]="busy()" (onClick)="remove.emit(p)" [ariaLabel]="'Delete ' + p.name" />
                            </span>
                        </li>
                    } @empty { <li class="text-muted-color">No pattern yet.</li> }
                </ul>
                <div class="flex flex-col gap-2">
                    <label for="pt-name" class="font-bold">{{ id ? 'Edit pattern' : 'New pattern' }}</label>
                    <input pInputText id="pt-name" [(ngModel)]="name" placeholder="Office 40h" maxlength="200" fluid />
                    @for (d of weekdays; track d; let i = $index) {
                        <div class="flex items-center gap-2">
                            <label class="w-12" [for]="'pt-day-' + i">{{ d }}</label>
                            <input pInputText [id]="'pt-day-' + i" [(ngModel)]="days[i]" placeholder="day off" class="flex-1" />
                        </div>
                    }
                    <small class="text-muted-color">Hours like 08:00-12:00, 13:00-17:00; empty is a day off.</small>
                    @if (error) { <small class="text-red-500">{{ error }}</small> }
                </div>
            </ng-template>
            <ng-template #footer>
                @if (id) { <p-button label="New instead" [text]="true" (onClick)="edit(null)" /> }
                <p-button label="Close" icon="pi pi-times" text (onClick)="visible.set(false)" />
                <p-button label="Save pattern" icon="pi pi-check" [disabled]="busy()" (onClick)="submit()" />
            </ng-template>
        </p-dialog>
    `
})
export class PlanningPatternsDialog {
    private cdr = inject(ChangeDetectorRef);
    patterns = input<WorkPattern[]>([]);
    busy = input(false);
    visible = model(false);
    save = output<PatternForm>();
    remove = output<WorkPattern>();

    weekdays = WEEKDAYS;
    id: string | undefined;
    name = '';
    days: string[] = [];
    error = '';

    open() {
        this.edit(null);
        this.visible.set(true);
    }

    edit(p: WorkPattern | null) {
        this.id = p?.id;
        this.name = p?.name ?? '';
        this.days = p ? p.week.map((d) => formatRanges(d).replace(/–/g, '-')) : ['08:00-12:00, 13:00-17:00', '08:00-12:00, 13:00-17:00', '08:00-12:00, 13:00-17:00', '08:00-12:00, 13:00-17:00', '08:00-12:00, 13:00-17:00', '', ''];
        this.error = '';
        this.cdr.markForCheck();
    }

    submit() {
        const week = this.days.map(parseRanges);
        const bad = week.find((d) => typeof d === 'string');
        this.error = !this.name.trim() ? 'A name is needed.' : (bad as string) ?? '';
        if (this.error) return;
        this.save.emit({ id: this.id, name: this.name.trim(), week: week as TimeRange[][] });
    }
}
