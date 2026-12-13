import { randomUUID } from 'node:crypto';
import type { Scope } from '@erp/contracts';
import { describe, expect, it } from 'vitest';
import { call, envelope, login, platform, startApp } from '../e2e-harness';

// Holidays and the presence-vs-planning report over HTTP: holidays skip leave days, plan nothing; lateness,
// overtime and absence computed on read; the department manager reads their subtree without permissions.
startApp();

const FEATURES = ['hr.employee', 'hr.leave', 'hr.attendance', 'hr.planning'];
const HR = [
  'hr.employee.read', 'hr.employee.write', 'hr.department.read', 'hr.department.write', 'hr.leave.read', 'hr.leave.write', 'hr.leave.approve',
  'hr.attendance.read', 'hr.attendance.manage', 'hr.planning.read', 'hr.planning.write', 'hr.planning.approve',
];
const newTenant = async () => (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'Report e2e' })).body.id as string;
const user = (tenantId: string, o: { permissions?: string[]; scope?: Scope; userId?: string; employeeId?: string; departmentId?: string; features?: string[] } = {}) => {
  const permissions = o.permissions ?? HR;
  return envelope({
    subject: { userId: o.userId ?? randomUUID(), username: 'u' },
    tenant: {
      tenantId, isolationMode: 'shared', status: 'active', features: o.features ?? FEATURES, permissions,
      scopes: Object.fromEntries(permissions.map((p) => [p, o.scope ?? 'tenant'])), employeeId: o.employeeId, departmentId: o.departmentId,
    },
  });
};
const r = (start: string, end: string) => ({ start, end });
const day = [r('08:00', '12:00'), r('13:00', '17:00')];
const WEEK = '2026-11-02'; // a Monday, in the past
const at = (date: string, time: string) => `${date}T${time}:00+01:00`; // Africa/Tunis, the tenant default

describe('hr report over HTTP', () => {
  it('holidays: guards, one per date, skipped when counting leave', async () => {
    const t = await newTenant();
    const admin = user(t);
    expect((await call('POST', '/hr/planning/holidays', user(t, { scope: 'department' }), { day: '2026-11-03', name: 'X' })).status).toBe(403);
    expect((await call('POST', '/hr/planning/holidays', admin, { day: '2026-11-03', name: 'Founders' })).status).toBe(201);
    expect((await call('POST', '/hr/planning/holidays', admin, { day: '2026-11-03', name: 'Again' })).status).toBe(409);
    expect((await call('GET', '/hr/planning/holidays?year=2026', admin)).body).toMatchObject([{ day: '2026-11-03', name: 'Founders' }]);
    expect((await call('GET', '/hr/planning/holidays?year=2026', user(await newTenant()))).body).toEqual([]);
  });

  it('compares presence with planning; the department manager reads their subtree', async () => {
    const t = await newTenant();
    const admin = user(t);
    const company = (await call('POST', '/hr/departments', admin, { name: 'Company' })).body;
    const ops = (await call('POST', '/hr/departments', admin, { name: 'Ops', parentId: company.id })).body;
    const bossLogin = await login(t);
    const hire = (firstName: string, departmentId: string, userId?: string) =>
      call('POST', '/hr/employees', admin, { firstName, lastName: 'L', email: 'p@t.test', departmentId, hireDate: '2026-01-05', userId }).then((x) => x.body);
    const boss = await hire('Boss', company.id, bossLogin);
    const ada = await hire('Ada', ops.id);
    await call('PATCH', `/hr/departments/${company.id}`, admin, { managerId: boss.id });
    const pattern = (await call('POST', '/hr/planning/patterns', admin, { name: 'Office', week: [day, day, day, day, day, [], []] })).body;
    await call('PUT', '/hr/planning/assignments', admin, { employeeId: ada.id, patternId: pattern.id, startDate: '2026-01-05' });

    // Tuesday is a holiday: leave over Tuesday–Wednesday costs one day.
    await call('POST', '/hr/planning/holidays', admin, { day: '2026-11-03', name: 'Founders' });
    const type = (await call('POST', '/hr/leave/types', admin, { name: 'Annual', annualDays: 20 })).body;
    const asked = await call('POST', '/hr/leave/requests', admin, { employeeId: ada.id, leaveTypeId: type.id, startDate: '2026-11-03', endDate: '2026-11-04' });
    expect(asked.body.days).toBe(1);
    const asBoss = user(t, { userId: bossLogin, employeeId: boss.id, departmentId: company.id, permissions: [] });
    // Ada has no manager: the Company manager approves, as the default workflow's department manager.
    const decided = await call('POST', `/workflow/requests/${asked.body.workflow.requestId}/decide`, asBoss, { revision: 0, state: 'approved', comment: null });
    expect(decided.status).toBe(200);

    // Monday 20 min late (one entry over lunch: the break counts as worked); Thursday 2 h over; Friday nothing.
    for (const [d, a, b] of [['2026-11-02', '08:20', '17:00'], ['2026-11-05', '08:00', '18:00']]) {
      expect((await call('POST', '/hr/attendance/entries', admin, { employeeId: ada.id, clockIn: at(d, a), clockOut: at(d, b), note: null })).status).toBe(201);
    }

    const rows = (await call('GET', `/hr/report?departmentId=${ops.id}&from=${WEEK}&to=2026-11-08`, asBoss)).body;
    expect(rows.map((x: { name: string }) => x.name)).toEqual(['Ada L']);
    expect(rows[0].days.map((d: { status: string }) => d.status)).toEqual(['present', 'holiday', 'leave', 'present', 'absent', 'off', 'off']);
    expect(rows[0].days[0]).toMatchObject({ planned: 480, worked: 520, late: 20, early: 0, overtime: 40 });
    expect(rows[0].days[3]).toMatchObject({ worked: 600, overtime: 120 });
    expect(rows[0].weeks).toEqual([{ weekStart: WEEK, planned: 1440, worked: 1120, overtime: 0 }]);
    expect(rows[0].totals).toMatchObject({ overtime: 160, weeklyOvertime: 0, lateDays: 1, lateMinutes: 20, absentDays: 1, leaveDays: 1 });

    // The planning grid agrees: holiday and leave plan 0 h, their hours stay visible; 1440 like the report's week.
    const plan = (await call('GET', `/hr/planning?employeeId=${ada.id}&from=${WEEK}&to=2026-11-08`, asBoss)).body[0].days;
    expect(plan.slice(1, 3)).toMatchObject([{ holiday: 'Founders', leave: true, minutes: 0, ranges: day }, { holiday: null, leave: true, minutes: 0, ranges: day }]);
    expect(plan[0]).toMatchObject({ holiday: null, leave: false, minutes: 480 });
    expect(plan.reduce((n: number, d: { minutes: number }) => n + d.minutes, 0)).toBe(1440);

    // Attendance without planning shows nobody; the report needs both features.
    const attendanceOnly = user(t, { permissions: ['hr.attendance.read'] });
    expect((await call('GET', `/hr/report?employeeId=${ada.id}&from=${WEEK}&to=2026-11-08`, attendanceOnly)).body).toEqual([]);
    const noPlanning = user(t, { features: ['hr.employee', 'hr.attendance'] });
    expect((await call('GET', `/hr/report?employeeId=${ada.id}&from=${WEEK}&to=2026-11-08`, noPlanning)).body.error.code).toBe('FEATURE_NOT_ENTITLED');
    expect((await call('GET', `/hr/report?employeeId=${ada.id}&from=${WEEK}&to=2026-11-08`, user(await newTenant()))).body).toEqual([]);
  }, 30_000);
});
