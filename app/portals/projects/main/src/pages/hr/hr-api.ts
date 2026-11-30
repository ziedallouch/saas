import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { GATEWAY_URL } from '@/auth/auth';

export interface Department { id: string; name: string; parentId: string | null }
export type EmployeeStatus = 'active' | 'left';
export interface Employee {
    id: string; userId: string | null; firstName: string; lastName: string; email: string; jobTitle: string | null;
    departmentId: string; managerId: string | null; hireDate: string; status: EmployeeStatus; leftOn: string | null;
}
export type ContractType = 'permanent' | 'fixed_term' | 'internship' | 'freelance';
export interface Contract { id: string; employeeId: string; type: ContractType; startDate: string; endDate: string | null }

export const CONTRACT_TYPES: { label: string; value: ContractType }[] = [
    { label: 'Permanent', value: 'permanent' },
    { label: 'Fixed term', value: 'fixed_term' },
    { label: 'Internship', value: 'internship' },
    { label: 'Freelance', value: 'freelance' }
];

/** HR calls through the gateway. The backend enforces feature, permission and scope; the UI only hides what would be refused. */
@Injectable({ providedIn: 'root' })
export class HrApi {
    private http = inject(HttpClient);
    private url = `${GATEWAY_URL}/hr`;
    /** The caller's permissions, for showing write actions. Empty until loaded or when the call fails. */
    readonly permissions = signal<string[]>([]);
    /** Resolves once the permissions are known (never rejects). */
    readonly ready = firstValueFrom(this.http.get<{ permissions: string[] }>(`${GATEWAY_URL}/permissions`))
        .then((p) => this.permissions.set(p.permissions))
        .catch(() => this.permissions.set([]));

    can = (permission: string) => this.permissions().includes(permission);

    departments = () => firstValueFrom(this.http.get<Department[]>(`${this.url}/departments`));
    createDepartment = (body: { name: string; parentId: string | null }) => firstValueFrom(this.http.post<Department>(`${this.url}/departments`, body));
    updateDepartment = (id: string, body: Partial<{ name: string; parentId: string | null }>) => firstValueFrom(this.http.patch<Department>(`${this.url}/departments/${id}`, body));
    deleteDepartment = (id: string) => firstValueFrom(this.http.delete<void>(`${this.url}/departments/${id}`));

    employees = () => firstValueFrom(this.http.get<Employee[]>(`${this.url}/employees`));
    createEmployee = (body: Partial<Employee>) => firstValueFrom(this.http.post<Employee>(`${this.url}/employees`, body));
    updateEmployee = (id: string, body: Partial<Employee>) => firstValueFrom(this.http.patch<Employee>(`${this.url}/employees/${id}`, body));
    contracts = (id: string) => firstValueFrom(this.http.get<Contract[]>(`${this.url}/employees/${id}/contracts`));
    addContract = (id: string, body: { type: ContractType; startDate: string; endDate: string | null }) =>
        firstValueFrom(this.http.post<Contract>(`${this.url}/employees/${id}/contracts`, body));
    me = () => firstValueFrom(this.http.get<Employee>(`${this.url}/me`));

    leaveTypes = () => firstValueFrom(this.http.get<LeaveType[]>(`${this.url}/leave/types`));
    createLeaveType = (body: { name: string; paid: boolean; annualDays: number | null }) => firstValueFrom(this.http.post<LeaveType>(`${this.url}/leave/types`, body));
    updateLeaveType = (id: string, body: Partial<{ name: string; paid: boolean; annualDays: number | null }>) =>
        firstValueFrom(this.http.patch<LeaveType>(`${this.url}/leave/types/${id}`, body));
    leaveRequests = () => firstValueFrom(this.http.get<LeaveRequest[]>(`${this.url}/leave/requests`));
    requestLeave = (body: { employeeId?: string; leaveTypeId: string; startDate: string; endDate: string; reason?: string }) =>
        firstValueFrom(this.http.post<LeaveRequest>(`${this.url}/leave/requests`, body));
    decideLeave = (id: string, decision: 'approve' | 'reject', note?: string) =>
        firstValueFrom(this.http.post<LeaveRequest>(`${this.url}/leave/requests/${id}/${decision}`, note ? { note } : {}));
    cancelLeave = (id: string) => firstValueFrom(this.http.post<LeaveRequest>(`${this.url}/leave/requests/${id}/cancel`, {}));
    /** Own balances when employeeId is omitted. */
    leaveBalances = (employeeId?: string) =>
        firstValueFrom(this.http.get<LeaveBalance[]>(`${this.url}/leave/balances`, { params: employeeId ? { employeeId } : {} }));
}

export interface LeaveType { id: string; name: string; paid: boolean; annualDays: number | null }
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export interface LeaveRequest {
    id: string; employeeId: string; employeeName: string; leaveTypeId: string; leaveTypeName: string; startDate: string; endDate: string;
    days: number; reason: string | null; status: LeaveStatus; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null;
    createdAt: string; canDecide: boolean; canCancel: boolean;
}
export interface LeaveBalance { leaveTypeId: string; leaveTypeName: string; year: number; allowance: number; taken: number; pending: number; remaining: number }

/** The API's own message, as-is: 400/403/404/409 explain themselves. A missing feature gets a plain sentence. */
export function apiMessage(e: unknown): string {
    if (!(e instanceof HttpErrorResponse)) return String(e);
    const err = e.error?.error;
    if (err?.code === 'FEATURE_NOT_ENTITLED') return 'This part of HR is not in your pack. Contact your provider to add it.';
    if (err?.code === 'PERMISSION_DENIED') return `You do not have access to this (${err.message}).`;
    return err?.message ?? `request failed (${e.status})`;
}
