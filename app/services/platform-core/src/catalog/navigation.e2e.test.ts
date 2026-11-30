import { randomUUID } from 'node:crypto';
import { connect, urls } from '@erp/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { call, envelope, platform, startApp } from '../e2e-harness';
import { syncManifestOn as syncManifest } from '../modules/catalog/infrastructure/catalog.repository.drizzle';

startApp();

// A module registered the way a deploy does it, through its manifest.
const m = `m${randomUUID().slice(0, 8)}`;
beforeAll(async () => {
  const c = await connect(urls.migrator);
  await c.query('BEGIN');
  await syncManifest(c, {
    module: m, name: 'HR',
    features: [{ code: `${m}.employee`, name: 'Employees' }, { code: `${m}.payroll`, name: 'Payroll', requires: [`${m}.employee`] }],
    permissions: [`${m}.employee.read`, `${m}.payroll.read`],
    navigation: [
      { code: 'employees', label: 'Employees', route: '/hr/employees', feature: `${m}.employee`, permission: `${m}.employee.read` },
      { code: 'payroll', label: 'Payroll', route: '/hr/payroll', feature: `${m}.payroll`, permission: `${m}.payroll.read` },
    ],
  });
  await c.query('COMMIT');
  await c.end();
});

const user = (features: string[], permissions: string[]) => envelope({
  tenant: { tenantId: randomUUID(), isolationMode: 'shared', status: 'active', features: features.map((f) => `${m}.${f}`), permissions: permissions.map((p) => `${m}.${p}`), scopes: {} },
});
async function menu(ctx: ReturnType<typeof user>) {
  const r = await call('GET', '/me/navigation', ctx);
  return r.status === 200 ? r.body.modules.find((x: { code: string }) => x.code === m) : r;
}

describe('GET /me/navigation', () => {
  it('entitled and permitted → available; permitted but not entitled → locked (upgrade prompt)', async () => {
    expect(await menu(user(['employee'], ['employee.read', 'payroll.read']))).toEqual({
      code: m, label: 'HR', status: 'available', items: [
        { code: 'employees', label: 'Employees', route: '/hr/employees', status: 'available' },
        { code: 'payroll', label: 'Payroll', route: '/hr/payroll', status: 'locked' },
      ],
    });
  });

  it('no permission → the item is absent, even when not entitled: never "upgrade to see salaries"', async () => {
    expect((await menu(user(['employee'], ['employee.read']))).items.map((i: { code: string }) => i.code)).toEqual(['employees']);
  });

  it('a module with only locked items is locked; with no items left it is absent', async () => {
    expect(await menu(user([], ['employee.read']))).toMatchObject({ status: 'locked', items: [{ code: 'employees', status: 'locked' }] });
    expect(await menu(user(['employee', 'payroll'], []))).toBeUndefined();
  });

  it('is the tenant menu: a platform context gets 403', async () => {
    expect((await call('GET', '/me/navigation', platform(['super-admin']))).status).toBe(403);
  });
});
