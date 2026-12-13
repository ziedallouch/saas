import { randomUUID } from 'node:crypto';
import type { Scope } from '@erp/contracts';
import { describe, expect, it } from 'vitest';
import { call, envelope, login, platform, startApp } from '../e2e-harness';

// hr.planning over HTTP: patterns, the department-manager relationship (whole subtree, never oneself),
// confirmed weeks as snapshots, the lock and the manager's override.
startApp();

const HR = ['hr.employee.read', 'hr.employee.write', 'hr.department.read', 'hr.department.write', 'hr.planning.read', 'hr.planning.write', 'hr.planning.approve'];
const newTenant = async () => (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'Planning e2e' })).body.id as string;
const user = (tenantId: string, o: { permissions?: string[]; scope?: Scope; userId?: string; employeeId?: string; departmentId?: string } = {}) => {
  const permissions = o.permissions ?? HR;
  return envelope({
    subject: { userId: o.userId ?? randomUUID(), username: 'u' },
    tenant: {
      tenantId, isolationMode: 'shared', status: 'active', features: ['hr.employee', 'hr.planning'], permissions,
      scopes: Object.fromEntries(permissions.map((p) => [p, o.scope ?? 'tenant'])), employeeId: o.employeeId, departmentId: o.departmentId,
    },
  });
};
const r = (start: string, end: string) => ({ start, end });
const day = [r('08:00', '12:00'), r('13:00', '17:00')];
const office = [day, day, day, day, day, [], []];
const WEEK = '2027-03-01'; // a Monday

describe('hr.planning over HTTP', () => {
  it('guards: feature, pattern admin, naming a department manager', async () => {
    const t = await newTenant();
    const noFeature = envelope({ subject: { userId: randomUUID(), username: 'u' }, tenant: { tenantId: t, isolationMode: 'shared', status: 'active', features: ['hr.employee'], permissions: HR, scopes: {} } });
    expect((await call('GET', '/hr/planning/patterns', noFeature)).body.error.code).toBe('FEATURE_NOT_ENTITLED');
    expect((await call('POST', '/hr/planning/patterns', user(t, { scope: 'department' }), { name: 'X', week: office })).status).toBe(403);
    expect((await call('POST', '/hr/planning/patterns', user(t), { name: 'Bad', week: [day] })).status).toBe(400);
    const dept = (await call('POST', '/hr/departments', user(t), { name: 'Company' })).body;
    expect(dept.managerId).toBeNull();
    expect((await call('PATCH', `/hr/departments/${dept.id}`, user(t, { scope: 'department', departmentId: dept.id }), { managerId: null })).status).toBe(403);
  });

  it('a department manager plans, confirms and overrides their subtree, never themselves', async () => {
    const t = await newTenant();
    const admin = user(t);
    const company = (await call('POST', '/hr/departments', admin, { name: 'Company' })).body;
    const ops = (await call('POST', '/hr/departments', admin, { name: 'Ops', parentId: company.id })).body;
    const [bossLogin, miaLogin] = [await login(t), await login(t)];
    const hire = (firstName: string, departmentId: string, userId?: string) =>
      call('POST', '/hr/employees', admin, { firstName, lastName: 'L', email: 'p@t.test', departmentId, hireDate: '2026-01-05', userId }).then((x) => x.body);
    const boss = await hire('Boss', company.id, bossLogin);
    const mia = await hire('Mia', ops.id, miaLogin);
    const ada = await hire('Ada', ops.id);
    expect((await call('PATCH', `/hr/departments/${company.id}`, admin, { managerId: boss.id })).body.managerId).toBe(boss.id);
    await call('PATCH', `/hr/departments/${ops.id}`, admin, { managerId: mia.id });

    const pattern = await call('POST', '/hr/planning/patterns', admin, { name: 'Office', week: office });
    expect(pattern).toMatchObject({ status: 201, body: { name: 'Office' } });
    for (const e of [ada, mia]) await call('PUT', '/hr/planning/assignments', admin, { employeeId: e.id, patternId: pattern.body.id, startDate: '2027-01-04' });

    // Mia holds no planning permission: the department-manager relationship is enough.
    const asMia = user(t, { userId: miaLogin, employeeId: mia.id, departmentId: ops.id, permissions: [] });
    const q = `/hr/planning?departmentId=${ops.id}&from=${WEEK}&to=2027-03-07`;
    const plan = (await call('GET', q, asMia)).body;
    expect(plan.map((p: { name: string }) => p.name)).toEqual(['Ada L', 'Mia L']);
    expect(plan[0]).toMatchObject({ canEdit: true, canConfirm: true, canOverrideConfirmed: true });
    expect(plan[1]).toMatchObject({ canEdit: false, canConfirm: false });
    expect(plan[0].days[0]).toMatchObject({ date: WEEK, minutes: 480, source: 'pattern', confirmed: false });

    const tue = await call('PUT', '/hr/planning/days', asMia, { employeeId: ada.id, date: '2027-03-02', ranges: [], note: 'training' });
    expect(tue.body.days[1]).toMatchObject({ source: 'override', minutes: 0, note: 'training' });
    expect((await call('PUT', '/hr/planning/days', asMia, { employeeId: mia.id, date: '2027-03-02', ranges: [] })).status).toBe(403); // own

    const confirmed = await call('POST', '/hr/planning/weeks/confirm', asMia, { departmentId: ops.id, weekStart: WEEK });
    expect(confirmed.body).toMatchObject({ done: ['Ada L'], skipped: [{ name: 'Mia L' }] });

    // Locked: HR with write scope but not the manager must reopen first; the manager overrides directly.
    expect((await call('PUT', '/hr/planning/days', admin, { employeeId: ada.id, date: '2027-03-03', ranges: [r('09:00', '12:00')] })).status).toBe(409);
    const wed = await call('PUT', '/hr/planning/days', asMia, { employeeId: ada.id, date: '2027-03-03', ranges: [r('09:00', '13:00')] });
    expect(wed.body.days[2]).toMatchObject({ source: 'confirmed', minutes: 240 });

    // A pattern change reaches the next week, never the confirmed one.
    await call('PATCH', `/hr/planning/patterns/${pattern.body.id}`, admin, { week: [[r('08:00', '12:00')], day, day, day, day, [], []] });
    const twoWeeks = (await call('GET', `/hr/planning?employeeId=${ada.id}&from=${WEEK}&to=2027-03-08`, asMia)).body[0].days;
    expect([twoWeeks[0].minutes, twoWeeks[7].minutes]).toEqual([480, 240]);

    // Mia's own week is confirmed one level up, by the manager of the parent department.
    const asBoss = user(t, { userId: bossLogin, employeeId: boss.id, departmentId: company.id, permissions: [] });
    expect((await call('POST', '/hr/planning/weeks/confirm', asBoss, { departmentId: ops.id, weekStart: WEEK })).body)
      .toMatchObject({ done: ['Mia L'], skipped: [{ name: 'Ada L', reason: 'already confirmed' }] });
    expect((await call('POST', '/hr/planning/weeks/reopen', asMia, { departmentId: ops.id, weekStart: WEEK })).body).toMatchObject({ done: ['Ada L'] });
    expect((await call('POST', '/hr/planning/weeks/confirm', asMia, { departmentId: ops.id, weekStart: '2027-03-02' })).status).toBe(400); // not a Monday

    // A holiday plans 0 h, as in the time report, but keeps its hours visible.
    expect((await call('POST', '/hr/planning/holidays', admin, { day: '2027-03-04', name: 'Fête' })).status).toBe(201);
    const thu = (await call('GET', `/hr/planning?employeeId=${ada.id}&from=${WEEK}&to=2027-03-07`, asMia)).body[0].days;
    expect(thu[3]).toMatchObject({ holiday: 'Fête', minutes: 0, ranges: day });
    expect(thu[4]).toMatchObject({ holiday: null, minutes: 480 });

    // Pattern in use cannot be deleted; another tenant sees nothing.
    expect((await call('DELETE', `/hr/planning/patterns/${pattern.body.id}`, admin)).status).toBe(409);
    expect((await call('GET', `/hr/planning?employeeId=${ada.id}&from=${WEEK}&to=2027-03-07`, user(await newTenant()))).body).toEqual([]);
  }, 30_000);

  it('a pattern for a period: replaced inside it, the previous one resumes after it', async () => {
    const t = await newTenant();
    const admin = user(t);
    const dept = (await call('POST', '/hr/departments', admin, { name: 'Company' })).body;
    const ada = (await call('POST', '/hr/employees', admin, { firstName: 'Ada', lastName: 'L', email: 'p@t.test', departmentId: dept.id, hireDate: '2026-01-05' })).body;
    const officeP = (await call('POST', '/hr/planning/patterns', admin, { name: 'Office', week: office })).body;
    const night = (await call('POST', '/hr/planning/patterns', admin, { name: 'Night', week: office })).body;
    const put = (patternId: string | null, startDate: string, endDate?: string) =>
      call('PUT', '/hr/planning/assignments', admin, { employeeId: ada.id, patternId, startDate, endDate });
    await put(officeP.id, '2027-01-04');
    await put(night.id, '2027-02-01', '2027-02-07'); // Office resumes on 02-08
    await put(null, '2027-03-15'); // inside the coming period: dropped, but it is what was in force after it
    const res = await put(night.id, '2027-03-01', '2027-03-21');
    expect(res.body.map((a: { startDate: string; patternName: string | null }) => [a.startDate, a.patternName]))
      .toEqual([['2027-01-04', 'Office'], ['2027-02-01', 'Night'], ['2027-02-08', 'Office'], ['2027-03-01', 'Night'], ['2027-03-22', null]]);
    expect((await put(night.id, '2027-03-10', '2027-03-01')).status).toBe(400);
  }, 30_000);
});
