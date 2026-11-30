import { randomUUID } from 'node:crypto';
import { connect, urls } from '@erp/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { syncManifestOn as syncManifest } from '../modules/catalog/infrastructure/catalog.repository.drizzle';
import { call, envelope, platform, startApp } from '../e2e-harness';

startApp();

// Documentation §9: a module downgrade is a soft-lock. The gate lives entirely in the
// entitlement layer; data and tenant configuration are never touched, and re-upgrade is
// instant. Nothing in the code implements a "downgrade" — this test pins that down.

const m = `m${randomUUID().slice(0, 8)}`;
const [employee, payroll] = [`${m}.employee`, `${m}.payroll`];

beforeAll(async () => {
  const c = await connect(urls.migrator);
  await c.query('BEGIN');
  await syncManifest(c, {
    module: m, name: 'HR',
    features: [{ code: employee, name: 'Employees' }, { code: payroll, name: 'Payroll', requires: [employee] }],
    permissions: [`${m}.payroll.read`],
    navigation: [{ code: 'payroll', label: 'Payroll', route: '/hr/payroll', feature: payroll, permission: `${m}.payroll.read` }],
  });
  await c.query('COMMIT');
  await c.end();
});

let n = 0;
async function published(features: string[]) {
  const pack = (await call('POST', '/admin/packs', platform(['product-admin']), { code: `${m}_${n++}`, name: 'P', billingCycle: 'monthly' })).body;
  const v = pack.versions[0].id;
  await call('PUT', `/admin/pack-versions/${v}/features`, platform(['product-admin']), { features });
  await call('PUT', `/admin/pack-versions/${v}/price`, platform(['pricing-admin']), { price: String(10 * features.length), currency: 'EUR' });
  await call('POST', `/admin/pack-versions/${v}/publish`, platform(['product-admin']));
  return v as string;
}

describe('module downgrade is a soft-lock', () => {
  it('drops the feature from the entitlement, leaves roles untouched, and re-upgrade restores it at once', async () => {
    const [growth, starter] = [await published([employee, payroll]), await published([employee])];
    const t = (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'T' })).body.id;
    const sub = (v: string, method = 'PUT') => call(method, `/admin/tenants/${t}/subscription`, platform(['super-admin'], t), { packVersionId: v });
    const admin = envelope({ tenant: { tenantId: t, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {}, admin: true } });
    const features = async () => (await call('GET', '/entitlement', admin)).body.features;

    await sub(growth, 'POST');
    const role = (await call('POST', '/roles', admin, { name: 'Payroll clerk', permissions: [`${m}.payroll.read`] })).body;
    expect(await features()).toEqual([employee, payroll]);

    await sub(starter); // downgrade
    expect(await features()).toEqual([employee]);
    expect((await call('GET', '/roles', admin)).body.filter((r: { isSystem: boolean }) => !r.isSystem)).toEqual([role]); // configuration kept, not stripped
    const clerk = envelope({ tenant: { tenantId: t, isolationMode: 'shared', status: 'active', features: [employee], permissions: [`${m}.payroll.read`], scopes: {} } });
    const menu = (await call('GET', '/me/navigation', clerk)).body.modules.find((x: { code: string }) => x.code === m);
    expect(menu.items).toEqual([expect.objectContaining({ code: 'payroll', status: 'locked' })]); // upsell, not gone

    await sub(growth); // re-upgrade: no repair step
    expect(await features()).toEqual([employee, payroll]);
  });
});
