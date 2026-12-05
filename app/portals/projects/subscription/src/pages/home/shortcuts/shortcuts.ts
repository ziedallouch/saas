import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

export interface Shortcut { label: string; hint: string; icon: string; link: string }

@Component({
    selector: 'app-shortcuts',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [RouterLink],
    templateUrl: './shortcuts.html'
})
export class Shortcuts {
    actions = input<Shortcut[]>([]);
}
