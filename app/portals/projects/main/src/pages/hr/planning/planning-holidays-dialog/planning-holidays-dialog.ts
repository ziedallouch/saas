import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { Holiday } from '../../hr.models';
import { dayLabel } from '../planning-format';

/** The company's holidays of one year: they plan no work and are not counted in new leave requests. */
@Component({
    selector: 'app-planning-holidays-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule],
    template: `
        <p-dialog [(visible)]="visible" [style]="{ width: '480px' }" [breakpoints]="{ '640px': '95vw' }" header="Holidays" [modal]="true">
            <ng-template #content>
                <div class="flex items-center justify-center gap-2 mb-2">
                    <p-button icon="pi pi-chevron-left" [text]="true" (onClick)="year.set(year() - 1)" ariaLabel="Previous year" />
                    <span class="font-semibold">{{ year() }}</span>
                    <p-button icon="pi pi-chevron-right" [text]="true" (onClick)="year.set(year() + 1)" ariaLabel="Next year" />
                </div>
                <ul class="list-none p-0 m-0 mb-4">
                    @for (h of holidays(); track h.id) {
                        <li class="flex items-center justify-between py-1">
                            <span><b>{{ label(h.day) }}</b> — {{ h.name }}</span>
                            <p-button icon="pi pi-trash" severity="danger" [text]="true" [disabled]="busy()" (onClick)="remove.emit(h)" [ariaLabel]="'Delete ' + h.name" />
                        </li>
                    } @empty { <li class="text-muted-color">No holiday this year.</li> }
                </ul>
                <div class="grid grid-cols-[auto_1fr] gap-2 items-end">
                    <div>
                        <label for="hd-day" class="block font-bold mb-2">Date</label>
                        <input pInputText type="date" id="hd-day" [(ngModel)]="day" />
                    </div>
                    <div>
                        <label for="hd-name" class="block font-bold mb-2">Name</label>
                        <input pInputText id="hd-name" [(ngModel)]="name" maxlength="200" placeholder="Independence Day" fluid />
                    </div>
                </div>
            </ng-template>
            <ng-template #footer>
                <p-button label="Close" icon="pi pi-times" text (onClick)="visible.set(false)" />
                <p-button label="Add holiday" icon="pi pi-plus" [disabled]="busy() || !day || !name.trim()" (onClick)="add.emit({ day, name: name.trim() })" />
            </ng-template>
        </p-dialog>
    `
})
export class PlanningHolidaysDialog {
    holidays = input<Holiday[]>([]);
    busy = input(false);
    visible = model(false);
    year = model(new Date().getFullYear());
    add = output<{ day: string; name: string }>();
    remove = output<Holiday>();

    day = '';
    name = '';
    label = dayLabel;

    /** Clears the form after a holiday was added. */
    reset() {
        this.day = '';
        this.name = '';
    }
}
