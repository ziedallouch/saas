import { randomUUID } from 'node:crypto';
import { TenantConnectionProvider } from '@erp/nest-platform';
import { asTenant, connect, urls } from '@erp/testing';
import { Pool, type Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, envelope, platform, startApp } from './e2e-harness';
import { recordDenial } from './modules/access/application/record-denial';
import { DrizzleRoleRepository } from './modules/access/infrastructure/role.repository.drizzle';
import { TenantTxAdapter } from './shared/infrastructure/tenant-tx.adapter';

const securityAudit = (db: TenantConnectionProvider) => recordDenial(new TenantTxAdapter(db), new DrizzleRoleRepository());

startApp(); // for creating tenants through the API

let db: Client;
let pool: Pool;
beforeAll(async () => { db = await connect(urls.app); pool = new Pool({ connectionString: urls.app, max: 2 }); });
afterAll(async () => { await db?.end(); await pool?.end(); });

const newTenant = async () => (await call('POST', '/admin/tenants', platform(['super-admin']), { name: 'T' })).body.id as string;
const user = (tenantId: string) => envelope({
  subject: { userId: 'emp-7', username: 'e' },
  tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {} },
});
const events = (tenantId: string) => asTenant(db, tenantId, async () =>
  (await db.query('SELECT kind, actor_id, request_id, detail FROM platform.security_event')).rows);

describe('security audit', () => {
  it('records a permission denial under the denied user\'s tenant, invisible to other tenants', async () => {
    const [a, b] = [await newTenant(), await newTenant()];
    const ctx = user(a);
    await securityAudit(new TenantConnectionProvider(pool)).permissionDenied(ctx, 'hr.payroll.read');
    expect(await events(a)).toEqual([{ kind: 'permission_denied', actor_id: 'emp-7', request_id: ctx.requestId, detail: { permission: 'hr.payroll.read' } }]);
    expect(await events(b)).toEqual([]);
  });

  it('is append-only for erp_app', async () => {
    const t = await newTenant();
    await securityAudit(new TenantConnectionProvider(pool)).permissionDenied(user(t), 'hr.payroll.read');
    for (const sql of ['UPDATE platform.security_event SET actor_id = $1', 'DELETE FROM platform.security_event WHERE actor_id <> $1']) {
      await expect(asTenant(db, t, () => db.query(sql, [randomUUID()]))).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('a platform context has no tenant to file under: nothing is written', async () => {
    await expect(securityAudit(new TenantConnectionProvider(pool)).permissionDenied(platform(['support']), 'hr.payroll.read')).resolves.toBeUndefined();
  });
});
