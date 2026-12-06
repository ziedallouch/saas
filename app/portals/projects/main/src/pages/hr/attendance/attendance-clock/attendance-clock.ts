import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { AttendanceEntry } from '../../hr.models';

/** The caller's punch card: whether they are clocked in, today's total, and the one button that applies. */
@Component({
    selector: 'app-attendance-clock',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ButtonModule],
    template: `
        <div class="card flex flex-wrap items-center justify-between gap-4">
            <div>
                <div class="text-xl font-semibold">{{ open() ? 'Clocked in since ' + since() : 'Not clocked in' }}</div>
                <div class="text-muted-color">
                    Today: {{ today() }}
                    @if (requireLocation()) { · your location is recorded with each punch }
                </div>
            </div>
            <p-button [label]="open() ? 'Clock out' : 'Clock in'" [icon]="open() ? 'pi pi-sign-out' : 'pi pi-sign-in'"
                [severity]="open() ? 'danger' : 'success'" size="large" [loading]="busy()" (onClick)="punch.emit(open() ? 'clock-out' : 'clock-in')" />
        </div>
    `
})
export class AttendanceClock {
    /** The caller's open entry, if any. */
    open = input<AttendanceEntry | null>(null);
    /** Formatted total worked today. */
    today = input('0h00');
    requireLocation = input(false);
    busy = input(false);
    punch = output<'clock-in' | 'clock-out'>();

    since = computed(() => {
        const o = this.open();
        return o ? new Intl.DateTimeFormat(undefined, { timeZone: o.timezone, hour: '2-digit', minute: '2-digit', weekday: 'short' }).format(new Date(o.clockIn)) : '';
    });
}
