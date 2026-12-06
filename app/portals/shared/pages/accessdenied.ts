import { Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { currentUser, logout } from '@/auth/auth';

// `?reason=admin`: the user may use the app but not the page (the tenant-admin guard), so they get a way home.
@Component({
    selector: 'app-accessdenied',
    imports: [ButtonModule, RouterLink],
    template: `
        <div class="flex flex-col items-center justify-center min-h-screen gap-4 p-8 text-center">
            <i class="pi pi-lock text-5xl text-muted-color"></i>
            <h1 class="text-3xl font-bold m-0">Access denied</h1>
            @if (adminOnly) {
                <p class="text-muted-color m-0">This page is for your company's administrators. Ask one of them if you need access.</p>
                <p-button label="Back to home" icon="pi pi-home" routerLink="/" />
            } @else {
                <p class="text-muted-color m-0">The account {{ user.username }} cannot use this application.</p>
                <p-button label="Sign in with another account" icon="pi pi-sign-out" (onClick)="logout()" />
            }
        </div>
    `
})
export class AccessDenied {
    user = currentUser();
    logout = logout;
    adminOnly = inject(ActivatedRoute).snapshot.queryParamMap.get('reason') === 'admin';
}
