import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { hours } from '../../attendance/attendance-format';
import { PlannedDay } from '../../hr.models';
import { formatRanges } from '../planning-format';

/** One planned day, shared by the week grid and the month view: hours, total, and how it came to be. */
@Component({
    selector: 'app-planning-day-cell',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { class: 'block' },
    template: `
        <button type="button" class="w-full min-h-16 text-left p-2 rounded-border border border-surface text-sm"
            [class.cursor-pointer]="editable()" [class.cursor-default]="!editable()" [class.bg-emphasis]="day().source === 'override'"
            [disabled]="!editable()" (click)="pick.emit(day())" [attr.aria-label]="label()">
            @if (away(); as a) {
                <div class="font-medium text-primary truncate" [title]="a"><i class="pi text-xs mr-1" [class]="day().holiday ? 'pi-star' : 'pi-calendar-minus'"></i>{{ a }}</div>
                @if (day().ranges.length) { <div class="text-xs text-muted-color line-through">{{ text() }}</div> }
            } @else {
                <div>{{ text() }}</div>
            }
            <div class="flex items-center justify-between text-muted-color text-xs mt-1">
                <span>{{ total() }}</span>
                @if (day().confirmed) { <i class="pi pi-lock" title="Confirmed week"></i> }
                @else if (day().source === 'override') { <i class="pi pi-pencil" title="Changed for this day"></i> }
            </div>
            @if (day().note) { <div class="text-xs text-muted-color truncate" [title]="day().note">{{ day().note }}</div> }
        </button>
    `
})
export class PlanningDayCell {
    day = input.required<PlannedDay>();
    editable = input(false);
    pick = output<PlannedDay>();

    text = computed(() => (this.day().ranges.length ? formatRanges(this.day().ranges) : this.day().source === 'none' ? 'Not planned' : 'Off'));
    total = computed(() => (this.day().minutes ? hours(this.day().minutes) : ''));
    /** Why the day plans nothing: the holiday's name, else 'Leave'. The leave type stays private. */
    away = computed(() => this.day().holiday ?? (this.day().leave ? 'Leave' : null));
    label = computed(() => `${this.day().date}: ${this.away() ? `${this.away()}, ` : ''}${this.text()}${this.day().confirmed ? ', confirmed' : ''}`);
}
