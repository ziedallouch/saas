import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';

@Component({
    selector: 'app-notfound',
    imports: [RouterLink, ButtonModule],
    template: `
        <div class="flex flex-col items-center justify-center min-h-screen gap-4 p-8 text-center">
            <h1 class="text-6xl font-bold m-0">404</h1>
            <p class="text-muted-color m-0">This page does not exist.</p>
            <p-button label="Back to home" icon="pi pi-home" routerLink="/" />
        </div>
    `
})
export class Notfound {}
