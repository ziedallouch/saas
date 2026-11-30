import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { Component, inject, provideAppInitializer, provideZonelessChangeDetection, Signal } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { CanActivateFn, provideRouter, Router, RouterOutlet, Routes, withInMemoryScrolling } from '@angular/router';
import Aura from '@primeuix/themes/aura';
import { providePrimeNG } from 'primeng/config';
import { APP_MENU } from '@/layout/components/app.menu';
import { authInterceptor, authReady, initAuth, PortalKind, userFits } from '@/auth/auth';
import { AccessDenied } from '@/pages/accessdenied';
import { Notfound } from '@/pages/notfound';

@Component({ selector: 'app-root', imports: [RouterOutlet], template: `<router-outlet />` })
class AppRoot {}

/** Both portals boot the same Freya shell behind Keycloak login; only client, routes and menu differ. */
export function bootstrapPortal(o: { clientId: string; kind: PortalKind; routes: Routes; menu: any[] | (() => Signal<any[]>) }) {
    const fits: CanActivateFn = async () => {
        const router = inject(Router);
        await authReady();
        return userFits(o.kind) || router.parseUrl('/accessdenied');
    };
    bootstrapApplication(AppRoot, {
        providers: [
            provideAppInitializer(() => initAuth(o.clientId)),
            provideRouter(
                [
                    ...o.routes.map((r) => ({ ...r, canActivate: [fits] })),
                    { path: 'accessdenied', component: AccessDenied },
                    { path: 'notfound', component: Notfound },
                    { path: '**', redirectTo: '/notfound' }
                ],
                withInMemoryScrolling({ anchorScrolling: 'enabled', scrollPositionRestoration: 'enabled' })
            ),
            provideHttpClient(withFetch(), withInterceptors([authInterceptor])),
            provideZonelessChangeDetection(),
            providePrimeNG({ theme: { preset: Aura, options: { darkModeSelector: '.app-dark' } } }),
            // A function menu runs in the injector, so it can call the API (the tenant portal's module menu).
            typeof o.menu === 'function' ? { provide: APP_MENU, useFactory: o.menu } : { provide: APP_MENU, useValue: o.menu }
        ]
    }).catch((err) => console.error(err));
}
