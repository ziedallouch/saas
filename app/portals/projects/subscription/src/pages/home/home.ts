import { Component } from '@angular/core';
import { Connection } from '@/pages/connection';

@Component({
    selector: 'app-home',
    imports: [Connection],
    template: `
        <div class="card">
            <h1 class="text-2xl font-semibold mb-2">Subscription administration</h1>
            <p class="text-muted-color m-0">Staff portal. Tenant subscriptions, packs and pricing land here next.</p>
            <div class="mt-6"><app-connection /></div>
        </div>
    `
})
export class Home {}
