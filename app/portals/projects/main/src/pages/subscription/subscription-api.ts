import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { GATEWAY_URL } from '@/auth/auth';
import { CatalogModule, Entitlement, Subscription } from './subscription.models';

/** The signed-in tenant's own subscription, the module catalog and what the pack unlocks. */
@Injectable({ providedIn: 'root' })
export class SubscriptionApi {
    private http = inject(HttpClient);

    /** null when the tenant has no subscription yet (404). */
    subscription() {
        return firstValueFrom(this.http.get<Subscription>(`${GATEWAY_URL}/subscription`)).catch((e) => {
            if (e instanceof HttpErrorResponse && e.status === 404) return null;
            throw e;
        });
    }

    catalog() {
        return firstValueFrom(this.http.get<CatalogModule[]>(`${GATEWAY_URL}/catalog`));
    }

    entitlement() {
        return firstValueFrom(this.http.get<Entitlement>(`${GATEWAY_URL}/entitlement`));
    }
}
