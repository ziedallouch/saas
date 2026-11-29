import { HttpClient } from '@angular/common/http';
import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of } from 'rxjs';
import { currentUser, GATEWAY_URL } from '@/auth/auth';

/** Who is signed in, and one real call through the gateway (GET /catalog) proving the token chain works. */
@Component({
    selector: 'app-connection',
    template: `
        <p class="m-0">Signed in as <b>{{ user.name }}</b> ({{ user.username }}){{ user.roles.length ? ' · ' + user.roles.join(', ') : '' }}</p>
        <p class="text-muted-color m-0 mt-2">
            <i class="pi" [class.pi-check-circle]="api()?.ok" [class.pi-times-circle]="api() && !api()!.ok" [class.pi-spin]="!api()" [class.pi-spinner]="!api()"></i>
            API: {{ api()?.text ?? 'checking…' }}
        </p>
    `
})
export class Connection {
    user = currentUser();
    api = toSignal(
        inject(HttpClient)
            .get<{ modules?: unknown[] }>(`${GATEWAY_URL}/catalog`)
            .pipe(
                map(() => ({ ok: true, text: 'connected through the gateway' })),
                catchError((e) => of({ ok: false, text: e.error?.error?.message ?? `unreachable (${e.status})` }))
            )
    );
}
