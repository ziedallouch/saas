import { randomUUID } from 'node:crypto';
import type { Scope } from '@erp/contracts';
import { describe, expect, it } from 'vitest';
import { call, envelope, login, platform, startApp } from '../e2e-harness';

// hr.mission over HTTP: guards, the shapes the portal reads, and the workflow round trip (approve, return, resubmit, withdraw).
startApp();

const HR = ['hr.employee.read', 'hr.employee.write', 'hr.department.read', 'hr.department.write', 'hr.mission.read', 'hr.mission.write', 'hr.mission.approve'];
const newTenant = async () => (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'Mission e2e' })).body.id as string;
const user = (tenantId: string, o: { permissions?: string[]; scope?: Scope; features?: string[]; userId?: string; employeeId?: string; departmentId?: string } = {}) => {
  const permissions = o.permissions ?? HR;
  return envelope({
    subject: { userId: o.userId ?? randomUUID(), username: 'u' },
    tenant: {
      tenantId, isolationMode: 'shared', status: 'active', features: o.features ?? ['hr.employee', 'hr.mission'], permissions,
      scopes: Object.fromEntries(permissions.map((p) => [p, o.scope ?? 'tenant'])), employeeId: o.employeeId, departmentId: o.departmentId,
    },
  });
};
const trip = { destination: 'Sfax plant', purpose: 'Audit the line', startDate: '2027-04-05', endDate: '2027-04-07' };

describe('hr.mission over HTTP', () => {
  it('guards: feature on every route, permission where declared, input validated', async () => {
    const t = await newTenant();
    expect((await call('GET', '/hr/missions', user(t, { features: ['hr.employee'] }))).body.error.code).toBe('FEATURE_NOT_ENTITLED');
    expect(await call('GET', '/hr/missions', user(t, { permissions: [] }))).toMatchObject({ status: 200, body: [] });
    expect((await call('POST', '/hr/missions', user(t, { permissions: ['hr.mission.read'] }), trip)).body.error.code).toBe('PERMISSION_DENIED');
    expect((await call('POST', '/hr/missions', user(t), { ...trip, destination: '  ' })).status).toBe(400);
  });

  it('a manager approves; returned missions are edited and resubmitted; overlaps and other tenants are refused', async () => {
    const t = await newTenant();
    const admin = user(t);
    const dept = (await call('POST', '/hr/departments', admin, { name: 'Company' })).body;
    const [bossLogin, adaLogin] = [await login(t), await login(t)];
    const person = (firstName: string, userId: string, managerId?: string) =>
      call('POST', '/hr/employees', admin, { firstName, lastName: 'L', email: 'p@t.test', departmentId: dept.id, hireDate: '2026-01-05', userId, managerId });
    const boss = (await person('Boss', bossLogin)).body;
    const ada = (await person('Ada', adaLogin, boss.id)).body;
    const asAda = user(t, { userId: adaLogin, employeeId: ada.id, departmentId: dept.id, scope: 'self', permissions: ['hr.mission.read', 'hr.mission.write'] });
    const asBoss = user(t, { userId: bossLogin, employeeId: boss.id, departmentId: dept.id, permissions: [] });

    expect((await call('POST', '/hr/missions', asAda, { ...trip, endDate: '2027-04-01' })).status).toBe(400); // ends before it starts
    const made = await call('POST', '/hr/missions', asAda, trip);
    expect(made).toMatchObject({ status: 201, body: { ...trip, employeeName: 'Ada L', status: 'pending', canCancel: true, workflow: { status: 'in_progress' } } });
    expect(Object.keys(made.body).sort()).toEqual([
      'canCancel', 'createdAt', 'decidedAt', 'decidedBy', 'decisionNote', 'destination', 'employeeId', 'employeeName', 'endDate',
      'id', 'purpose', 'startDate', 'status', 'workflow',
    ]);
    expect((await call('POST', '/hr/missions', asAda, { ...trip, startDate: '2027-04-07', endDate: '2027-04-09' })).status).toBe(409); // overlap

    // The boss sends it back; Ada edits and resubmits; the boss approves.
    const decide = `/workflow/requests/${made.body.workflow.requestId}/decide`;
    expect((await call('POST', decide, asBoss, { revision: 0, state: 'correct', comment: 'one day less' })).status).toBe(200);
    const fixed = await call('POST', `/hr/missions/${made.body.id}/resubmit`, asAda, { ...trip, endDate: '2027-04-06' });
    expect(fixed).toMatchObject({ status: 200, body: { endDate: '2027-04-06', status: 'pending', workflow: { status: 'in_progress' } } });
    expect(await call('POST', decide, asBoss, { revision: fixed.body.workflow.revision, state: 'approved', comment: 'ok' })).toMatchObject({ status: 200 });
    const [approved] = (await call('GET', '/hr/missions', asBoss)).body;
    expect(approved).toMatchObject({ status: 'approved', decidedBy: bossLogin, decisionNote: 'ok', canCancel: false });
    expect(await call('GET', '/workflow/inbox', asBoss)).toMatchObject({ status: 200, body: [] });

    // A second mission is withdrawn before anyone decides.
    const other = (await call('POST', '/hr/missions', asAda, { ...trip, startDate: '2027-05-03', endDate: '2027-05-03' })).body;
    expect((await call('POST', `/hr/missions/${other.id}/cancel`, asAda)).body).toMatchObject({ status: 'cancelled', canCancel: false });

    // Another tenant, at tenant scope, sees none of it.
    const stranger = user(await newTenant());
    expect((await call('GET', '/hr/missions', stranger)).body).toEqual([]);
    expect((await call('POST', `/hr/missions/${made.body.id}/cancel`, stranger)).status).toBe(404);
  });
});
