import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { TextareaModule } from 'primeng/textarea';
import { AttendanceRow, fromLocalInput, toLocalInput } from '../attendance-format';

export interface AttendanceEntryForm { id?: string; employeeId: string | null; clockIn: string; clockOut: string; note: string | null }

/** A manager adds a missed shift or corrects one. Times are typed in the browser's zone; the server keeps instants. */
@Component({
    selector: 'app-attendance-entry-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule, SelectModule, TextareaModule],
    template: `
        <p-dialog [(visible)]="visible" [style]="{ width: '480px' }" [breakpoints]="{ '640px': '95vw' }" [modal]="true"
            [header]="editing ? 'Correct — ' + editing.employeeName : 'Add entry'">
            <ng-template #content>
                <div class="flex flex-col gap-4">
                    @if (!editing) {
                        <div>
                            <label for="att-emp" class="block font-bold mb-2">Employee</label>
                            <p-select [(ngModel)]="employeeId" inputId="att-emp" [options]="employees()" optionLabel="name" optionValue="id"
                                [filter]="true" filterBy="name" placeholder="Select an employee" appendTo="body" fluid />
                        </div>
                    }
                    <div>
                        <label for="att-in" class="block font-bold mb-2">Clock in</label>
                        <input pInputText type="datetime-local" id="att-in" [(ngModel)]="clockIn" fluid />
                    </div>
                    <div>
                        <label for="att-out" class="block font-bold mb-2">Clock out</label>
                        <input pInputText type="datetime-local" id="att-out" [(ngModel)]="clockOut" fluid />
                    </div>
                    <small class="text-muted-color">Times are in your browser's time zone ({{ zone }}).</small>
                    <div>
                        <label for="att-note" class="block font-bold mb-2">Reason <span class="font-normal text-muted-color text-sm">(shown to the employee)</span></label>
                        <textarea pTextarea id="att-note" [(ngModel)]="note" rows="2" fluid maxlength="1000"></textarea>
                    </div>
                    @if (error) { <small class="text-red-500">{{ error }}</small> }
                </div>
            </ng-template>
            <ng-template #footer>
                <p-button label="Cancel" icon="pi pi-times" text (onClick)="visible.set(false)" />
                <p-button label="Save" icon="pi pi-check" [disabled]="busy()" (onClick)="submit()" />
            </ng-template>
        </p-dialog>
    `
})
export class AttendanceEntryDialog {
    private cdr = inject(ChangeDetectorRef);
    /** Employees the caller may add entries for. */
    employees = input<{ id: string; name: string }[]>([]);
    busy = input(false);
    visible = model(false);
    save = output<AttendanceEntryForm>();

    zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    editing: AttendanceRow | null = null;
    employeeId: string | null = null;
    clockIn = '';
    clockOut = '';
    note = '';
    error = '';

    open(row: AttendanceRow | null) {
        this.editing = row;
        this.employeeId = row?.employeeId ?? null;
        this.clockIn = row ? toLocalInput(row.clockIn) : '';
        this.clockOut = row?.clockOut ? toLocalInput(row.clockOut) : '';
        this.note = row?.note ?? '';
        this.error = '';
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit() {
        this.error = !this.employeeId ? 'Choose an employee.' : !this.clockIn || !this.clockOut ? 'Both times are needed.' : this.clockOut <= this.clockIn ? 'Clock out must be after clock in.' : '';
        if (this.error) return;
        this.save.emit({
            id: this.editing?.id, employeeId: this.employeeId, clockIn: fromLocalInput(this.clockIn), clockOut: fromLocalInput(this.clockOut), note: this.note.trim() || null
        });
    }
}
