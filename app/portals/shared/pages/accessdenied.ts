import { Component } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { currentUser, logout } from '@/auth/auth';

@Component({
    selector: 'app-accessdenied',
    imports: [ButtonModule],
    template: `
        <div class="flex flex-col items-center justify-center min-h-screen gap-4 p-8 text-center">
            <i class="pi pi-lock text-5xl text-muted-color"></i>
            <h1 class="text-3xl font-bold m-0">Access denied</h1>
            <p class="text-muted-color m-0">The account {{ user.username }} cannot use this application.</p>
            <p-button label="Sign in with another account" icon="pi pi-sign-out" (onClick)="logout()" />
        </div>
    `
})
export class AccessDenied {
    user = currentUser();
    logout = logout;
}
