import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { GATEWAY_URL } from '@/auth/auth';
import { Assignment, DefinitionView, Directory, Graph, InboxItem, StuckItem } from './workflow.models';

/** Approval-engine calls through the gateway. Who may decide or administer is the backend's call. */
@Injectable({ providedIn: 'root' })
export class WorkflowApi {
    private http = inject(HttpClient);
    private url = `${GATEWAY_URL}/workflow`;
    private admin = `${this.url}/admin`;

    inbox = () => firstValueFrom(this.http.get<InboxItem[]>(`${this.url}/inbox`));
    /** id is the workflow request id (WorkflowStatus.requestId), not the document id. */
    decide = (id: string, body: { revision: number; state: string; comment: string | null }) =>
        firstValueFrom(this.http.post<unknown>(`${this.url}/requests/${id}/decide`, body));

    // Tenant-admin only (Task 11 builds the screens).
    types = () => firstValueFrom(this.http.get<{ code: string; name: string }[]>(`${this.admin}/types`));
    directory = () => firstValueFrom(this.http.get<Directory>(`${this.admin}/directory`));
    definitions = (type?: string) => firstValueFrom(this.http.get<DefinitionView[]>(`${this.admin}/definitions`, { params: type ? { type } : {} }));
    createDefinition = (body: { documentType: string; name: string; graph: Graph }) => firstValueFrom(this.http.post<DefinitionView>(`${this.admin}/definitions`, body));
    saveDraft = (id: string, graph: Graph) => firstValueFrom(this.http.put<DefinitionView>(`${this.admin}/definitions/${id}/draft`, { graph }));
    publish = (id: string) => firstValueFrom(this.http.post<DefinitionView>(`${this.admin}/definitions/${id}/publish`, {}));
    assignments = (type: string) => firstValueFrom(this.http.get<Assignment[]>(`${this.admin}/assignments`, { params: { type } }));
    assign = (body: { documentType: string; departmentId: string | null; definitionId: string | null }) =>
        firstValueFrom(this.http.put<Assignment[]>(`${this.admin}/assignments`, body));
    stuck = () => firstValueFrom(this.http.get<StuckItem[]>(`${this.admin}/requests`, { params: { stuck: 'true' } }));
    returnStuck = (id: string, comment: string) => firstValueFrom(this.http.post<unknown>(`${this.admin}/requests/${id}/return`, { comment }));
    moveStuck = (id: string, level: string, comment: string) => firstValueFrom(this.http.post<unknown>(`${this.admin}/requests/${id}/move`, { level, comment }));
    cancelStuck = (id: string, comment: string) => firstValueFrom(this.http.post<unknown>(`${this.admin}/requests/${id}/cancel`, { comment }));
}
