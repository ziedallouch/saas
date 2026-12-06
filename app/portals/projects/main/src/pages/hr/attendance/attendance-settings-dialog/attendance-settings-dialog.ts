import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import { InputNumberModule } from 'primeng/inputnumber';
import { SelectModule } from 'primeng/select';
import { AttendanceSettings } from '../../hr.models';

/** Company-wide attendance settings: the default time zone, whether punches need a location, the lateness grace. */
@Component({
    selector: 'app-attendance-settings-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, CheckboxModule, DialogModule, InputNumberModule, SelectModule],
    template: `
        <p-dialog [(visible)]="visible" [style]="{ width: '450px' }" [breakpoints]="{ '640px': '95vw' }" header="Attendance settings" [modal]="true">
            <ng-template #content>
                <div class="flex flex-col gap-4">
                    <div>
                        <label for="att-tz" class="block font-bold mb-2">Default time zone</label>
                        <p-select [(ngModel)]="form.timezone" inputId="att-tz" [options]="zones" [filter]="true" appendTo="body" fluid />
                        <small class="text-muted-color">For employees without their own zone. Existing entries keep the zone they were punched in.</small>
                    </div>
                    <div class="flex items-center gap-2">
                        <p-checkbox [(ngModel)]="form.requireLocation" [binary]="true" inputId="att-loc" />
                        <label for="att-loc">Require the employee's location to clock in or out</label>
                    </div>
                    <div>
                        <label for="att-grace" class="block font-bold mb-2">Lateness grace (minutes)</label>
                        <p-inputnumber [(ngModel)]="form.lateGraceMinutes" inputId="att-grace" [min]="0" [max]="120" [showButtons]="true" fluid />
                        <small class="text-muted-color">A clock-in this late, or a clock-out this early, is not counted in the time report.</small>
                    </div>
                </div>
            </ng-template>
            <ng-template #footer>
                <p-button label="Cancel" icon="pi pi-times" text (onClick)="visible.set(false)" />
                <p-button label="Save" icon="pi pi-check" [disabled]="busy()" (onClick)="save.emit(form)" />
            </ng-template>
        </p-dialog>
    `
})
export class AttendanceSettingsDialog {
    private cdr = inject(ChangeDetectorRef);
    busy = input(false);
    visible = model(false);
    save = output<AttendanceSettings>();

    zones = Intl.supportedValuesOf('timeZone');
    form: AttendanceSettings = { timezone: 'Africa/Tunis', requireLocation: false, lateGraceMinutes: 5 };

    open(s: AttendanceSettings) {
        this.form = { ...s };
        this.visible.set(true);
        this.cdr.markForCheck();
    }
}
