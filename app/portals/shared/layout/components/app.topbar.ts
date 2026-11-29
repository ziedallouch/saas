import { Component, ElementRef, inject, ViewChild } from '@angular/core';
import { RouterModule } from '@angular/router';
import { CommonModule } from '@angular/common';
import { StyleClassModule } from 'primeng/styleclass';
import { LayoutService } from '@/layout/service/layout.service';
import { ButtonModule } from 'primeng/button';
import { AppSidebar } from './app.sidebar';
import { currentUser, logout } from '@/auth/auth';

// Freya's topbar without the demo search, avatar image and right panel.
@Component({
    selector: '[app-topbar]',
    standalone: true,
    imports: [RouterModule, CommonModule, StyleClassModule, AppSidebar, ButtonModule],
    template: `
        <div class="topbar-start">
            <button pButton #menubutton type="button" class="topbar-menubutton p-trigger duration-300" (click)="onMenuButtonClick()">
                <i class="pi pi-bars"></i>
            </button>
        </div>
        <div class="layout-topbar-menu-section">
            <div app-sidebar></div>
        </div>
        <div class="topbar-end">
            <ul class="topbar-menu">
                <li class="topbar-item">
                    <a pStyleClass="@next" enterFromClass="!hidden" enterActiveClass="animate-scalein" leaveToClass="!hidden" leaveActiveClass="animate-fadeout" [hideOnOutsideClick]="true" class="cursor-pointer">
                        <p-button type="button" icon="pi pi-user" rounded text severity="secondary" ariaLabel="Account"></p-button>
                    </a>
                    <ul [class]="'topbar-menu active-topbar-menu !p-6 w-60 z-1000 !hidden'">
                        <li role="menuitem" class="!m-0">
                            <span class="block mb-4 text-muted-color">{{ user.name }}</span>
                            <a (click)="logout()" class="cursor-pointer flex items-center hover:text-primary-500 duration-200">
                                <i class="pi pi-fw pi-sign-out mr-2"></i>
                                <span>Logout</span>
                            </a>
                        </li>
                    </ul>
                </li>
                <li>
                    <button pButton type="button" icon="pi pi-cog" class="flex-shrink-0 !rounded-xl !w-8 !h-8" (click)="onConfigButtonClick()" aria-label="Layout settings"></button>
                </li>
            </ul>
        </div>
    `,
    host: {
        class: 'layout-topbar'
    }
})
export class AppTopbar {
    layoutService = inject(LayoutService);

    el = inject(ElementRef);

    @ViewChild('menubutton') menuButton!: ElementRef;

    @ViewChild(AppSidebar) appSidebar!: AppSidebar;

    onMenuButtonClick() {
        this.layoutService.toggleMenu();
    }

    onConfigButtonClick() {
        this.layoutService.toggleConfigSidebar();
    }

    user = currentUser();

    logout = logout;
}
