import { Component, computed, ElementRef, inject, InjectionToken, isSignal, Signal, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { AppMenuitem } from '@/layout/components/app.menuitem';

/** Each app provides its own menu (Freya's item shape: label, icon, path, routerLink, items): fixed, or a signal that fills in after load. */
export const APP_MENU = new InjectionToken<any[] | Signal<any[]>>('APP_MENU');

@Component({
    selector: '[app-menu]',
    standalone: true,
    imports: [CommonModule, AppMenuitem, RouterModule],
    template: `<ul class="layout-menu" #menuContainer>
        @for (item of model(); track item.path ?? $index) {
            @if (!item.separator) {
                <li app-menuitem [item]="item" [root]="true"></li>
            } @else {
                <li class="menu-separator"></li>
            }
        }
    </ul>`,
    host: {
        class: 'layout-menu-container'
    }
})
export class AppMenu {
    el: ElementRef = inject(ElementRef);

    @ViewChild('menuContainer') menuContainer!: ElementRef;

    private menu = inject(APP_MENU);
    model = computed(() => (isSignal(this.menu) ? this.menu() : this.menu));
}
