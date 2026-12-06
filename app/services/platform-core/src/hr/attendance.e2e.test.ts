import { randomUUID } from 'node:crypto';
import type { Scope } from '@erp/contracts';
import { describe, expect, it } from 'vitest';
import { call, envelope, login, platform, startApp } from '../e2e-harness';

// hr.attendance over HTTP: guards, punches, the manager's corrections, and who sees where a punch came from.
startApp();

const HR = ['hr.employee.read', 'hr.employee.write', 'hr.department.read', 'hr.department.write', 'hr.attendance.read', 'hr.attendance.write', 'hr.attendance.manage'];
const newTenant = async () => (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'Attendance e2e' })).body.id as string;
const user = (tenantId: string, o: { permissions?: string[]; scope?: Scope; features?: string[]; userId?: string; employeeId?: string; departmentId?: string } = {}) => {
  const permissions = o.permissions ?? HR;
  return envelope({
    subject: { userId: o.userId ?? randomUUID(), username: 'u' }, clientIp: '203.0.113.7',
    tenant: {
      tenantId, isolationMode: 'shared', status: 'active', features: o.features ?? ['hr.employee', 'hr.attendance'], permissions,
      scopes: Object.fromEntries(permissions.map((p) => [p, o.scope ?? 'tenant'])), employeeId: o.employeeId, departmentId: o.departmentId,
    },
  });
};
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

describe('hr.attendance over HTTP', () => {
  it('guards: feature on every route, permission where declared', async () => {
    const t = await newTenant();
    const q = `/hr/attendance/entries?from=2027-01-01&to=2027-01-31`;
    expect((await call('GET', q, user(t, { features: ['hr.employee'] }))).body.error.code).toBe('FEATURE_NOT_ENTITLED');
    expect((await call('POST', '/hr/attendance/clock-in', user(t, { permissions: [] }), {})).body.error.code).toBe('PERMISSION_DENIED');
    expect(await call('GET', `/hr/attendance/entries?employeeId=${randomUUID()}&from=2027-01-01&to=2027-01-31`, user(t, { permissions: [] })))
      .toMatchObject({ status: 200, body: [] });
    expect((await call('GET', '/hr/attendance/entries?from=2027-01-01&to=2027-12-31', user(t))).status).toBe(400); // range too wide
    expect((await call('PUT', '/hr/attendance/settings', user(t, { scope: 'department' }), { timezone: 'UTC', requireLocation: false, lateGraceMinutes: 5 })).status).toBe(403);
    expect((await call('PUT', '/hr/attendance/settings', user(t), { timezone: 'Mars/Olympus', requireLocation: false, lateGraceMinutes: 5 })).status).toBe(400);
  });

  it('an employee punches; the manager corrects; location is the employee\'s and the manager\'s to see', async () => {
    const t = await newTenant();
    const admin = user(t);
    expect((await call('GET', '/hr/attendance/settings', admin)).body).toEqual({ timezone: 'Africa/Tunis', requireLocation: false, lateGraceMinutes: 5 });
    expect((await call('PUT', '/hr/attendance/settings', admin, { timezone: 'Africa/Tunis', requireLocation: true, lateGraceMinutes: 5 })).status).toBe(200);

    const dept = (await call('POST', '/hr/departments', admin, { name: 'Company' })).body;
    const [bossLogin, adaLogin, peerLogin] = [await login(t), await login(t), await login(t)];
    const person = (firstName: string, userId: string, managerId?: string, timezone?: string) =>
      call('POST', '/hr/employees', admin, { firstName, lastName: 'L', email: 'p@t.test', departmentId: dept.id, hireDate: '2026-01-05', userId, managerId, timezone });
    const boss = (await person('Boss', bossLogin)).body;
    const ada = (await person('Ada', adaLogin, boss.id, 'America/New_York')).body;
    expect(ada.timezone).toBe('America/New_York');
    const peer = (await person('Peer', peerLogin)).body;

    const asAda = user(t, { userId: adaLogin, employeeId: ada.id, departmentId: dept.id, scope: 'self', permissions: ['hr.attendance.read', 'hr.attendance.write'] });
    const here = { location: { latitude: 36.8065, longitude: 10.1815, accuracy: 25 } };
    expect((await call('POST', '/hr/attendance/clock-in', asAda, {})).status).toBe(400); // the tenant requires a location
    const punched = await call('POST', '/hr/attendance/clock-in', asAda, here);
    expect(punched).toMatchObject({ status: 201, body: {
      employeeName: 'Ada L', clockOut: null, timezone: 'America/New_York', source: 'clock', minutes: null, canEdit: false,
      punchIn: { ip: '203.0.113.7', location: here.location }, punchOut: null,
    } });
    expect((await call('POST', '/hr/attendance/clock-in', asAda, here)).status).toBe(409); // already in
    const out = await call('POST', '/hr/attendance/clock-out', asAda, here);
    expect(out).toMatchObject({ status: 200, body: { minutes: 0, punchOut: { ip: '203.0.113.7' } } });
    expect((await call('POST', '/hr/attendance/clock-out', asAda, here)).status).toBe(409); // not in

    // Ada cannot correct herself; her direct manager can, with no permission at all.
    const id = punched.body.id;
    const shift = { clockIn: daysAgo(1).toISOString(), clockOut: new Date(daysAgo(1).getTime() + 8 * 3600_000).toISOString() };
    expect((await call('PATCH', `/hr/attendance/entries/${id}`, asAda, { note: 'x' })).status).toBe(403);
    const asBoss = user(t, { userId: bossLogin, employeeId: boss.id, departmentId: dept.id, permissions: [] });
    const fixed = await call('PATCH', `/hr/attendance/entries/${id}`, asBoss, { ...shift, note: 'forgot to clock out' });
    expect(fixed).toMatchObject({ status: 200, body: { source: 'manual', minutes: 480, updatedBy: bossLogin, canEdit: true, punchIn: { ip: '203.0.113.7' } } });
    // The work date follows the zone the entry was punched in.
    const ny = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(shift.clockIn));
    expect(fixed.body.workDate).toBe(ny);
    expect((await call('POST', '/hr/attendance/entries', asBoss, { employeeId: ada.id, ...shift })).status).toBe(409); // overlaps
    // Not even tenant scope on hr.attendance.manage corrects one's own attendance.
    const bossAsHr = user(t, { userId: bossLogin, employeeId: boss.id, departmentId: dept.id });
    expect((await call('POST', '/hr/attendance/entries', bossAsHr, { employeeId: boss.id, ...shift })).status).toBe(403);

    // A colleague with department read scope sees the entry, not where it was punched.
    const asPeer = user(t, { userId: peerLogin, employeeId: peer.id, departmentId: dept.id, scope: 'department', permissions: ['hr.attendance.read'] });
    const q = `/hr/attendance/entries?employeeId=${ada.id}&from=${new Date(daysAgo(3)).toISOString().slice(0, 10)}&to=${today()}`;
    expect((await call('GET', q, asPeer)).body).toMatchObject([{ id, punchIn: null, punchOut: null, canEdit: false }]);
    expect((await call('PATCH', `/hr/attendance/entries/${id}`, asPeer, { note: 'x' })).status).toBe(403);

    // Another tenant cannot reach it; the manager deletes it.
    expect((await call('DELETE', `/hr/attendance/entries/${id}`, user(await newTenant()))).status).toBe(404);
    expect((await call('DELETE', `/hr/attendance/entries/${id}`, asBoss)).status).toBe(204);
    expect((await call('GET', q, asAda)).body).toEqual([]);
  }, 30_000);
});
