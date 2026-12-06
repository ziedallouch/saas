import { randomUUID } from 'node:crypto';
import type { Scope } from '@erp/contracts';
import { describe, expect, it } from 'vitest';
import { call, envelope, login, platform, startApp } from '../e2e-harness';

// hr.leave over HTTP: the guards, and the JSON shapes the portal's Leave page reads.
startApp();

const HR = ['hr.employee.read', 'hr.employee.write', 'hr.department.read', 'hr.department.write', 'hr.leave.read', 'hr.leave.write', 'hr.leave.approve'];
const newTenant = async () => (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'Leave e2e' })).body.id as string;
const user = (tenantId: string, o: { permissions?: string[]; scope?: Scope; features?: string[]; userId?: string; employeeId?: string; departmentId?: string } = {}) => {
  const permissions = o.permissions ?? HR;
  return envelope({
    subject: { userId: o.userId ?? randomUUID(), username: 'u' },
    tenant: {
      tenantId, isolationMode: 'shared', status: 'active', features: o.features ?? ['hr.employee', 'hr.leave'], permissions,
      scopes: Object.fromEntries(permissions.map((p) => [p, o.scope ?? 'tenant'])), employeeId: o.employeeId, departmentId: o.departmentId,
    },
  });
};

describe('hr.leave over HTTP', () => {
  it('guards: feature on every route, permission where declared', async () => {
    const t = await newTenant();
    expect((await call('GET', '/hr/leave/requests', user(t, { features: ['hr.employee'] }))).body.error.code).toBe('FEATURE_NOT_ENTITLED');
    expect((await call('GET', '/hr/leave/types', user(t, { permissions: [] }))).body.error.code).toBe('PERMISSION_DENIED');
    // Reading requests needs no permission (the relationship may grant it); with neither, nothing.
    expect(await call('GET', '/hr/leave/requests', user(t, { permissions: [] }))).toMatchObject({ status: 200, body: [] });
    expect((await call('POST', '/hr/leave/types', user(t, { scope: 'department' }), { name: 'X' })).status).toBe(403);
  });

  it('a manager approves a report\'s request with no permission; shapes as the portal reads them', async () => {
    const t = await newTenant();
    const admin = user(t);
    const dept = (await call('POST', '/hr/departments', admin, { name: 'Company' })).body;
    const [bossLogin, adaLogin] = [await login(t), await login(t)];
    const person = (firstName: string, userId: string, managerId?: string) =>
      call('POST', '/hr/employees', admin, { firstName, lastName: 'L', email: 'p@t.test', departmentId: dept.id, hireDate: '2026-01-05', userId, managerId });
    const boss = (await person('Boss', bossLogin)).body;
    const ada = (await person('Ada', adaLogin, boss.id)).body;

    const type = await call('POST', '/hr/leave/types', admin, { name: 'Annual', annualDays: 20 });
    expect(type).toMatchObject({ status: 201, body: { name: 'Annual', paid: true, annualDays: 20 } });
    expect((await call('PATCH', `/hr/leave/types/${type.body.id}`, admin, { annualDays: 22.5 })).body.annualDays).toBe(22.5);

    const asAda = user(t, { userId: adaLogin, employeeId: ada.id, departmentId: dept.id, scope: 'self', permissions: ['hr.leave.read', 'hr.leave.write'] });
    // A date that does not exist is a 400, not a database error.
    expect((await call('POST', '/hr/leave/requests', asAda, { leaveTypeId: type.body.id, startDate: '2027-02-30', endDate: '2027-03-03' })).status).toBe(400);
    const made = await call('POST', '/hr/leave/requests', asAda, { leaveTypeId: type.body.id, startDate: '2027-03-01', endDate: '2027-03-03', reason: 'trip' });
    expect(made).toMatchObject({ status: 201 });
    expect(Object.keys(made.body).sort()).toEqual([
      'canCancel', 'canDecide', 'createdAt', 'days', 'decidedAt', 'decidedBy', 'decisionNote', 'employeeId', 'employeeName', 'endDate',
      'id', 'leaveTypeId', 'leaveTypeName', 'reason', 'startDate', 'status',
    ]);
    expect(made.body).toMatchObject({ employeeName: 'Ada L', days: 3, status: 'pending', canDecide: false, canCancel: true, decidedAt: null });
    expect((await call('POST', `/hr/leave/requests/${made.body.id}/approve`, asAda, {})).status).toBe(403); // own request

    const asBoss = user(t, { userId: bossLogin, employeeId: boss.id, departmentId: dept.id, permissions: [] });
    expect((await call('GET', '/hr/leave/requests', asBoss)).body).toMatchObject([{ id: made.body.id, canDecide: true, canCancel: false }]);
    const approved = await call('POST', `/hr/leave/requests/${made.body.id}/approve`, asBoss, { note: 'ok' });
    expect(approved).toMatchObject({ status: 200, body: { status: 'approved', decidedBy: bossLogin, decisionNote: 'ok' } });
    expect(typeof approved.body.decidedAt).toBe('string');

    expect(await call('GET', `/hr/leave/balances?year=2027&employeeId=${ada.id}`, asBoss)).toMatchObject({
      status: 200, body: [{ leaveTypeId: type.body.id, leaveTypeName: 'Annual', year: 2027, allowance: 22.5, taken: 3, pending: 0, remaining: 19.5 }],
    });
    expect((await call('GET', '/hr/leave/balances?year=2027', asAda)).body[0].remaining).toBe(19.5);
    expect((await call('POST', `/hr/leave/requests/${made.body.id}/cancel`, asAda)).body.status).toBe('cancelled');

    // Another tenant, at tenant scope, cannot reach any of it.
    const other = user(await newTenant());
    expect((await call('POST', `/hr/leave/requests/${made.body.id}/reject`, other, {})).status).toBe(404);
    expect((await call('GET', `/hr/leave/balances?employeeId=${ada.id}`, other)).status).toBe(404);
  }, 30_000); // ~20 calls: the 5 s default is too short under full-suite load
});
