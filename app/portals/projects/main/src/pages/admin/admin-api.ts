import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { GATEWAY_URL } from '@/auth/auth';
import { Assignment, CatalogModule, Role, Scope, TenantUser } from './admin.models';

/** Tenant-admin calls through the gateway; the backend refuses anyone else. Errors are shown with apiMessage from hr-api. */
@Injectable({ providedIn: 'root' })
export class AdminApi {
    private http = inject(HttpClient);

    users = () => firstValueFrom(this.http.get<TenantUser[]>(`${GATEWAY_URL}/users`));
    createUser = (body: { email: string; firstName: string; lastName: string; password: string }) =>
        firstValueFrom(this.http.post<TenantUser>(`${GATEWAY_URL}/users`, body));
    setStatus = (id: string, status: TenantUser['status']) => firstValueFrom(this.http.put<TenantUser>(`${GATEWAY_URL}/users/${id}/status`, { status }));
    setUserRoles = (id: string, roles: { roleId: string; scope: Scope }[]) =>
        firstValueFrom(this.http.put<Assignment[]>(`${GATEWAY_URL}/users/${id}/roles`, { roles }));

    roles = () => firstValueFrom(this.http.get<Role[]>(`${GATEWAY_URL}/roles`));
    grantable = () => firstValueFrom(this.http.get<string[]>(`${GATEWAY_URL}/roles/permissions`));
    createRole = (body: { name: string; permissions: string[] }) => firstValueFrom(this.http.post<Role>(`${GATEWAY_URL}/roles`, body));
    updateRole = (id: string, body: { name: string; permissions: string[] }) => firstValueFrom(this.http.put<Role>(`${GATEWAY_URL}/roles/${id}`, body));
    deleteRole = (id: string) => firstValueFrom(this.http.delete<void>(`${GATEWAY_URL}/roles/${id}`));

    catalog = () => firstValueFrom(this.http.get<CatalogModule[]>(`${GATEWAY_URL}/catalog`));
}
