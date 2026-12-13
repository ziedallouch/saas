import { WorkflowStatus } from '../workflow/workflow.models';

/** managerId: confirms and overrides planning for this department and those below it. */
export interface Department { id: string; name: string; parentId: string | null; managerId: string | null }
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
export type LeaveView = 'mine' | 'decide' | 'all';
export interface LeaveRequest {
    id: string; employeeId: string; employeeName: string; leaveTypeId: string; leaveTypeName: string; startDate: string; endDate: string;
    days: number; reason: string | null; status: LeaveStatus; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null;
    createdAt: string; canCancel: boolean; workflow: WorkflowStatus | null;
}
export type MissionStatus = LeaveStatus;
export type TransportMode = 'company_car' | 'personal_car' | 'train' | 'bus' | 'plane' | 'taxi' | 'other';
export const TRANSPORT_LABELS: Record<TransportMode, string> = {
    company_car: 'Company car', personal_car: 'Personal car', train: 'Train', bus: 'Bus', plane: 'Plane', taxi: 'Taxi', other: 'Other'
};
export const MISSION_CURRENCIES = ['TND', 'EUR', 'USD'];
/** What the requester fills in; costs are optional estimates in `currency`. */
export interface MissionFields {
    destination: string; purpose: string; startDate: string; endDate: string; transportMode: TransportMode; currency: string;
    costTransport: number | null; costAccommodation: number | null; costMeals: number | null; costOther: number | null;
}
export interface MissionOrder extends MissionFields {
    id: string; employeeId: string; employeeName: string;
    status: MissionStatus; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null; createdAt: string;
    canCancel: boolean; workflow: WorkflowStatus | null;
}
export interface LeaveBalance { leaveTypeId: string; leaveTypeName: string; year: number; allowance: number; taken: number; pending: number; remaining: number }
export interface DepartmentRow extends Department { path: string; employees: number }

export interface AttendanceSettings { timezone: string; requireLocation: boolean; lateGraceMinutes: number }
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

/** Local wall time 'HH:MM'; an end not after its start runs into the next day. */
export interface TimeRange { start: string; end: string }
export interface WorkPattern { id: string; name: string; week: TimeRange[][] }
export type DaySource = 'none' | 'pattern' | 'override' | 'confirmed';
/** On a holiday (`holiday` is its name) or approved leave (`leave`), `minutes` is 0; `ranges` still show what was planned. */
export interface PlannedDay {
    date: string; ranges: TimeRange[]; minutes: number; source: DaySource; note: string | null; confirmed: boolean; holiday: string | null; leave: boolean;
}
export interface PlanRow {
    employeeId: string; name: string; departmentId: string; days: PlannedDay[];
    canEdit: boolean; canOverrideConfirmed: boolean; canConfirm: boolean;
}
export interface PatternAssignment { id: string; employeeId: string; patternId: string | null; patternName: string | null; startDate: string }
export interface WeekResult { done: string[]; skipped: { name: string; reason: string }[] }

export interface Holiday { id: string; day: string; name: string }
export type ReportStatus = 'off' | 'holiday' | 'leave' | 'present' | 'absent' | 'upcoming';
/** Minutes throughout. A holiday or leave day plans nothing; an open entry counts nothing yet. */
export interface ReportDay {
    date: string; status: ReportStatus; holiday: string | null; ranges: TimeRange[];
    planned: number; worked: number; overtime: number; late: number; early: number; open: boolean;
}
export interface ReportWeek { weekStart: string; planned: number; worked: number; overtime: number }
export interface ReportTotals {
    planned: number; worked: number; overtime: number; weeklyOvertime: number;
    lateDays: number; lateMinutes: number; earlyDays: number; earlyMinutes: number; absentDays: number; leaveDays: number;
}
export interface ReportRow { employeeId: string; name: string; departmentId: string; days: ReportDay[]; weeks: ReportWeek[]; totals: ReportTotals }
