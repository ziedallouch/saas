import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { GATEWAY_URL } from '@/auth/auth';
import {
    AttendanceEntry, AttendanceSettings, Contract, ContractType, Department, Employee, GeoLocation, Holiday, LeaveBalance, LeaveRequest, LeaveType, MissionOrder,
    PatternAssignment, PlanRow, ReportRow, TimeRange, WeekResult, WorkPattern
} from './hr.models';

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
    createDepartment = (body: { name: string; parentId: string | null; managerId?: string | null }) => firstValueFrom(this.http.post<Department>(`${this.url}/departments`, body));
    updateDepartment = (id: string, body: Partial<{ name: string; parentId: string | null; managerId: string | null }>) => firstValueFrom(this.http.patch<Department>(`${this.url}/departments/${id}`, body));
    deleteDepartment = (id: string) => firstValueFrom(this.http.delete<void>(`${this.url}/departments/${id}`));

    employees = () => firstValueFrom(this.http.get<Employee[]>(`${this.url}/employees`));
    createEmployee = (body: Partial<Employee>) => firstValueFrom(this.http.post<Employee>(`${this.url}/employees`, body));
    updateEmployee = (id: string, body: Partial<Employee>) => firstValueFrom(this.http.patch<Employee>(`${this.url}/employees/${id}`, body));
    contracts = (id: string) => firstValueFrom(this.http.get<Contract[]>(`${this.url}/employees/${id}/contracts`));
    addContract = (id: string, body: { type: ContractType; startDate: string; endDate: string | null }) =>
        firstValueFrom(this.http.post<Contract>(`${this.url}/employees/${id}/contracts`, body));
    me = () => firstValueFrom(this.http.get<Employee>(`${this.url}/me`));
    /** The tenant's sign-in accounts an employee can be linked to (needs hr.employee.write). */
    logins = () => firstValueFrom(this.http.get<{ id: string; email: string; firstName: string; lastName: string; status: 'active' | 'disabled' }[]>(`${this.url}/logins`));

    leaveTypes = () => firstValueFrom(this.http.get<LeaveType[]>(`${this.url}/leave/types`));
    createLeaveType = (body: { name: string; paid: boolean; annualDays: number | null }) => firstValueFrom(this.http.post<LeaveType>(`${this.url}/leave/types`, body));
    updateLeaveType = (id: string, body: Partial<{ name: string; paid: boolean; annualDays: number | null }>) =>
        firstValueFrom(this.http.patch<LeaveType>(`${this.url}/leave/types/${id}`, body));
    leaveRequests = () => firstValueFrom(this.http.get<LeaveRequest[]>(`${this.url}/leave/requests`));
    requestLeave = (body: { employeeId?: string; leaveTypeId: string; startDate: string; endDate: string; reason?: string }) =>
        firstValueFrom(this.http.post<LeaveRequest>(`${this.url}/leave/requests`, body));
    /** Edit a returned (or still-open, if allowed) request and send it again. */
    resubmitLeave = (id: string, body: { leaveTypeId: string; startDate: string; endDate: string; reason: string | null }) =>
        firstValueFrom(this.http.post<LeaveRequest>(`${this.url}/leave/requests/${id}/resubmit`, body));
    cancelLeave = (id: string) => firstValueFrom(this.http.post<LeaveRequest>(`${this.url}/leave/requests/${id}/cancel`, {}));
    /** Own balances when employeeId is omitted. */
    missions = () => firstValueFrom(this.http.get<MissionOrder[]>(`${this.url}/missions`));
    createMission = (body: { employeeId?: string; destination: string; purpose: string; startDate: string; endDate: string }) =>
        firstValueFrom(this.http.post<MissionOrder>(`${this.url}/missions`, body));
    resubmitMission = (id: string, body: { destination: string; purpose: string; startDate: string; endDate: string }) =>
        firstValueFrom(this.http.post<MissionOrder>(`${this.url}/missions/${id}/resubmit`, body));
    cancelMission = (id: string) => firstValueFrom(this.http.post<MissionOrder>(`${this.url}/missions/${id}/cancel`, {}));

    leaveBalances = (employeeId?: string) =>
        firstValueFrom(this.http.get<LeaveBalance[]>(`${this.url}/leave/balances`, { params: employeeId ? { employeeId } : {} }));

    attendanceSettings = () => firstValueFrom(this.http.get<AttendanceSettings>(`${this.url}/attendance/settings`));
    saveAttendanceSettings = (body: AttendanceSettings) => firstValueFrom(this.http.put<AttendanceSettings>(`${this.url}/attendance/settings`, body));
    /** Every entry the caller may read whose work date is in [from, to] (at most 92 days). */
    attendance = (from: string, to: string) => firstValueFrom(this.http.get<AttendanceEntry[]>(`${this.url}/attendance/entries`, { params: { from, to } }));
    punch = (kind: 'clock-in' | 'clock-out', location: GeoLocation | null) =>
        firstValueFrom(this.http.post<AttendanceEntry>(`${this.url}/attendance/${kind}`, { location }));
    addAttendance = (body: { employeeId: string; clockIn: string; clockOut: string; note: string | null }) =>
        firstValueFrom(this.http.post<AttendanceEntry>(`${this.url}/attendance/entries`, body));
    correctAttendance = (id: string, body: { clockIn: string; clockOut: string; note: string | null }) =>
        firstValueFrom(this.http.patch<AttendanceEntry>(`${this.url}/attendance/entries/${id}`, body));
    deleteAttendance = (id: string) => firstValueFrom(this.http.delete<void>(`${this.url}/attendance/entries/${id}`));

    patterns = () => firstValueFrom(this.http.get<WorkPattern[]>(`${this.url}/planning/patterns`));
    createPattern = (body: { name: string; week: TimeRange[][] }) => firstValueFrom(this.http.post<WorkPattern>(`${this.url}/planning/patterns`, body));
    updatePattern = (id: string, body: { name: string; week: TimeRange[][] }) => firstValueFrom(this.http.patch<WorkPattern>(`${this.url}/planning/patterns/${id}`, body));
    deletePattern = (id: string) => firstValueFrom(this.http.delete<void>(`${this.url}/planning/patterns/${id}`));
    /** One department's members, or one employee; at most 62 days. */
    plan = (q: { from: string; to: string; departmentId?: string; employeeId?: string }) =>
        firstValueFrom(this.http.get<PlanRow[]>(`${this.url}/planning`, { params: q }));
    assignments = (employeeId: string) => firstValueFrom(this.http.get<PatternAssignment[]>(`${this.url}/planning/assignments`, { params: { employeeId } }));
    assign = (body: { employeeId: string; patternId: string | null; startDate: string }) =>
        firstValueFrom(this.http.put<PatternAssignment[]>(`${this.url}/planning/assignments`, body));
    unassign = (id: string) => firstValueFrom(this.http.delete<void>(`${this.url}/planning/assignments/${id}`));
    /** ranges null: back to the pattern. */
    planDay = (body: { employeeId: string; date: string; ranges: TimeRange[] | null; note: string | null }) =>
        firstValueFrom(this.http.put<PlanRow>(`${this.url}/planning/days`, body));
    planWeek = (action: 'confirm' | 'reopen', body: { departmentId: string; weekStart: string }) =>
        firstValueFrom(this.http.post<WeekResult>(`${this.url}/planning/weeks/${action}`, body));
    holidays = (year: number) => firstValueFrom(this.http.get<Holiday[]>(`${this.url}/planning/holidays`, { params: { year } }));
    createHoliday = (body: { day: string; name: string }) => firstValueFrom(this.http.post<Holiday>(`${this.url}/planning/holidays`, body));
    deleteHoliday = (id: string) => firstValueFrom(this.http.delete<void>(`${this.url}/planning/holidays/${id}`));

    /** Presence against planning: one department's members, or one employee; at most 62 days. */
    report = (q: { from: string; to: string; departmentId?: string; employeeId?: string }) =>
        firstValueFrom(this.http.get<ReportRow[]>(`${this.url}/report`, { params: q }));
}
