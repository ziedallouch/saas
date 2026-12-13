import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { GATEWAY_URL } from '@/auth/auth';
import { CatalogModule, IsolationMode, MoveResult, NewStaff, Pack, PlatformRole, Provisioned, StaffUser, Subscription, Tenant, UnassignedFeature, VersionSubscribers } from './admin.models';

/** Staff calls. The gateway only honours the acting-on header for staff; the backend checks it matches the path. */
@Injectable({ providedIn: 'root' })
export class AdminApi {
    private http = inject(HttpClient);

    packs() {
        return firstValueFrom(this.http.get<Pack[]>(`${GATEWAY_URL}/admin/packs`));
    }

    /** Pack writes return the whole pack. */
    newDraft(packId: string) {
        return firstValueFrom(this.http.post<Pack>(`${GATEWAY_URL}/admin/packs/${packId}/versions`, {}));
    }

    savePackFeatures(versionId: string, features: string[]) {
        return firstValueFrom(this.http.put<Pack>(`${GATEWAY_URL}/admin/pack-versions/${versionId}/features`, { features }));
    }

    publishPackVersion(versionId: string) {
        return firstValueFrom(this.http.post<Pack>(`${GATEWAY_URL}/admin/pack-versions/${versionId}/publish`, {}));
    }

    subscriberCounts(packId: string) {
        return firstValueFrom(this.http.get<VersionSubscribers[]>(`${GATEWAY_URL}/admin/packs/${packId}/subscribers`));
    }

    /** Server-side: every active tenant on another version of the pack, one prorated change each. */
    moveSubscribers(versionId: string) {
        return firstValueFrom(this.http.post<MoveResult>(`${GATEWAY_URL}/admin/pack-versions/${versionId}/move-subscribers`, {}));
    }

    catalog() {
        return firstValueFrom(this.http.get<CatalogModule[]>(`${GATEWAY_URL}/catalog`));
    }

    unassignedFeatures() {
        return firstValueFrom(this.http.get<UnassignedFeature[]>(`${GATEWAY_URL}/admin/catalog/unassigned-features`));
    }

    provisionTenant(body: { name: string; packVersionId: string | null; adminEmail?: string; isolationMode: IsolationMode }) {
        return firstValueFrom(this.http.post<Provisioned>(`${GATEWAY_URL}/admin/tenants/provision`, body));
    }

    /** Idempotent; 409 unless the tenant is active (a dedicated tenant's database must be provisioned first). */
    provisionAdmin(id: string, email: string) {
        return firstValueFrom(this.http.post<NonNullable<Provisioned['admin']>>(`${GATEWAY_URL}/admin/tenants/${id}/admin-user`, { email }, { headers: actingOn(id) }));
    }

    /** Every tenant (name and status only); opening one goes through tenant(id). */
    tenants() {
        return firstValueFrom(this.http.get<Tenant[]>(`${GATEWAY_URL}/admin/tenants`));
    }

    tenant(id: string) {
        return firstValueFrom(this.http.get<Tenant>(`${GATEWAY_URL}/admin/tenants/${id}`, { headers: actingOn(id) }));
    }

    /** null when the tenant has no subscription yet (404). */
    subscription(tenantId: string) {
        return firstValueFrom(this.http.get<Subscription>(`${GATEWAY_URL}/admin/tenants/${tenantId}/subscription`, { headers: actingOn(tenantId) })).catch((e) => {
            if (e instanceof HttpErrorResponse && e.status === 404) return null;
            throw e;
        });
    }

    /** POST assigns a first subscription, PUT changes the pack of an existing one. */
    saveSubscription(tenantId: string, packVersionId: string | null, exists: boolean) {
        const url = `${GATEWAY_URL}/admin/tenants/${tenantId}/subscription`;
        const body = { packVersionId };
        const headers = actingOn(tenantId);
        return firstValueFrom(exists ? this.http.put<Subscription>(url, body, { headers }) : this.http.post<Subscription>(url, body, { headers }));
    }

    staff() {
        return firstValueFrom(this.http.get<StaffUser[]>(`${GATEWAY_URL}/admin/staff`));
    }

    createStaff(body: NewStaff) {
        return firstValueFrom(this.http.post<StaffUser>(`${GATEWAY_URL}/admin/staff`, body));
    }

    setStaffRoles(id: string, roles: PlatformRole[]) {
        return firstValueFrom(this.http.put<StaffUser>(`${GATEWAY_URL}/admin/staff/${id}/roles`, { roles }));
    }

    setStaffStatus(id: string, status: 'active' | 'disabled') {
        return firstValueFrom(this.http.put<StaffUser>(`${GATEWAY_URL}/admin/staff/${id}/status`, { status }));
    }
}

const actingOn = (tenantId: string) => new HttpHeaders({ 'x-erp-acting-on': tenantId });
