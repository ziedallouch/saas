import { provideHttpClient, withFetch } from '@angular/common/http';
import { Component, provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, RouterOutlet, Routes, withEnabledBlockingInitialNavigation, withInMemoryScrolling } from '@angular/router';
import Aura from '@primeuix/themes/aura';
import { providePrimeNG } from 'primeng/config';
import { APP_MENU } from '@/layout/components/app.menu';

@Component({ selector: 'app-root', imports: [RouterOutlet], template: `<router-outlet />` })
class AppRoot {}

/** Both portals boot the same Freya shell; only their routes and menu differ. */
export function bootstrapPortal(routes: Routes, menu: any[]) {
    bootstrapApplication(AppRoot, {
        providers: [
            provideRouter(routes, withInMemoryScrolling({ anchorScrolling: 'enabled', scrollPositionRestoration: 'enabled' }), withEnabledBlockingInitialNavigation()),
            provideHttpClient(withFetch()),
            provideZonelessChangeDetection(),
            providePrimeNG({ theme: { preset: Aura, options: { darkModeSelector: '.app-dark' } } }),
            { provide: APP_MENU, useValue: menu }
        ]
    }).catch((err) => console.error(err));
}
