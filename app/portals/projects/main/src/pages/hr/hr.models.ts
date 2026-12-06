export interface Department { id: string; name: string; parentId: string | null }
export type EmployeeStatus = 'active' | 'left';
export interface Employee {
    id: string; userId: string | null; firstName: string; lastName: string; email: string; jobTitle: string | null;
    departmentId: string; managerId: string | null; hireDate: string; status: EmployeeStatus; leftOn: string | null;
    /** IANA zone; null = the company default from the Attendance settings. */
    timezone: string | null;
}
/** An employee as the Employees table shows it: names resolved for display and search. */
export interface EmployeeRow extends Employee { name: string; department: string; manager: string }
export type ContractType = 'permanent' | 'fixed_term' | 'internship' | 'freelance';
export interface Contract { id: string; employeeId: string; type: ContractType; startDate: string; endDate: string | null }

export const CONTRACT_TYPES: { label: string; value: ContractType }[] = [
    { label: 'Permanent', value: 'permanent' },
    { label: 'Fixed term', value: 'fixed_term' },
    { label: 'Internship', value: 'internship' },
    { label: 'Freelance', value: 'freelance' }
];

export interface LeaveType { id: string; name: string; paid: boolean; annualDays: number | null }
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type LeaveDecision = 'approve' | 'reject';
export type LeaveView = 'mine' | 'decide' | 'all';
export interface LeaveRequest {
    id: string; employeeId: string; employeeName: string; leaveTypeId: string; leaveTypeName: string; startDate: string; endDate: string;
    days: number; reason: string | null; status: LeaveStatus; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null;
    createdAt: string; canDecide: boolean; canCancel: boolean;
}
export interface LeaveBalance { leaveTypeId: string; leaveTypeName: string; year: number; allowance: number; taken: number; pending: number; remaining: number }
export interface DepartmentRow extends Department { path: string; employees: number }

export interface AttendanceSettings { timezone: string; requireLocation: boolean }
export interface GeoLocation { latitude: number; longitude: number; accuracy: number | null }
/** Where a punch came from; null on entries the caller may only read. */
export interface Punch { ip: string | null; location: GeoLocation | null }
export interface AttendanceEntry {
    id: string; employeeId: string; employeeName: string; clockIn: string; clockOut: string | null;
    /** The zone the entry was punched in; its times are shown in it. */
    timezone: string; workDate: string; source: 'clock' | 'manual'; note: string | null;
    punchIn: Punch | null; punchOut: Punch | null; minutes: number | null; canEdit: boolean;
    updatedBy: string | null; updatedAt: string | null;
}
export type AttendanceView = 'mine' | 'team';
