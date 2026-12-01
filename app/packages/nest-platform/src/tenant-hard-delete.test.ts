import { randomUUID } from 'node:crypto';
import { connect, urls } from '@erp/testing';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HardDeleteError, hardDeleteTenant } from './tenant-hard-delete';

// As erp_migrator, the role the ops script runs as. Each test is rolled back.
let db: Client;
beforeAll(async () => { db = await connect(urls.migrator); });
afterAll(async () => { await db?.end(); });

async function rolledBack(fn: () => Promise<void>) {
  await db.query('BEGIN');
  try { await fn(); } finally { await db.query('ROLLBACK'); }
}

/** A tenant with rows in every kind of table: a user, roles, a subscription and its money trail. */
async function seedTenant(status: string) {
  const t = randomUUID();
  await db.query("SELECT set_config('app.tenant_id', $1, true)", [t]);
  await db.query('INSERT INTO platform.tenant (id, name, status) VALUES ($1, $2, $3)', [t, 'T', status]);
  const role = (await db.query("INSERT INTO platform.role (tenant_id, name) VALUES ($1, 'R') RETURNING id", [t])).rows[0].id;
  await db.query("INSERT INTO platform.role_permission (tenant_id, role_id, permission) VALUES ($1, $2, 'hr.leave.read')", [t, role]);
  const user = randomUUID();
  await db.query("INSERT INTO platform.tenant_user (tenant_id, id, email, first_name, last_name) VALUES ($1, $2, 'u@t.test', 'U', 'Ser')", [t, user]);
  await db.query("INSERT INTO platform.user_role (tenant_id, user_id, role_id, scope) VALUES ($1, $2, $3, 'self')", [t, user, role]);
  const pack = (await db.query('INSERT INTO platform.pack (code, name) VALUES ($1, $1) RETURNING id', [`p${t.slice(0, 8)}`])).rows[0].id;
  const v = (await db.query("INSERT INTO platform.pack_version (pack_id, version, billing_cycle) VALUES ($1, 1, 'monthly') RETURNING id", [pack])).rows[0].id;
  const sub = (await db.query(
    "INSERT INTO platform.subscription (tenant_id, pack_version_id, current_period_start, current_period_end) VALUES ($1, $2, now(), now() + interval '1 month') RETURNING id",
    [t, v],
  )).rows[0].id;
  await db.query(
    "INSERT INTO platform.subscription_change (tenant_id, subscription_id, to_pack_version_id, proration, currency, actor_id) VALUES ($1, $2, $3, 12.50, 'EUR', 'u')",
    [t, sub, v],
  );
  await db.query("INSERT INTO platform.security_event (tenant_id, kind, actor_id, request_id, detail) VALUES ($1, 'permission_denied', 'u', 'r', '{}')", [t]);
  return t;
}

const remaining = async (t: string) => {
  await db.query("SELECT set_config('app.tenant_id', $1, true)", [t]);
  const tables = ['platform.role', 'platform.role_permission', 'platform.tenant_user', 'platform.user_role', 'platform.subscription', 'platform.subscription_change', 'platform.security_event'];
  const counts = await Promise.all(tables.map(async (x) => (await db.query(`SELECT count(*)::int AS n FROM ${x} WHERE tenant_id = $1`, [t])).rows[0].n));
  const tenant = (await db.query('SELECT count(*)::int AS n FROM platform.tenant WHERE id = $1', [t])).rows[0].n;
  return [...counts, tenant].reduce((a, b) => a + b, 0);
};

describe('hard delete', () => {
  it('removes every row of a soft-deleted tenant, children first, and leaves other tenants alone', () => rolledBack(async () => {
    const [gone, kept] = [await seedTenant('soft_deleted'), await seedTenant('active')];
    const report = await hardDeleteTenant(db, gone);
    expect(report.deleted).toMatchObject({
      'platform.role': 1, 'platform.role_permission': 1, 'platform.tenant_user': 1, 'platform.user_role': 1, 'platform.subscription': 1,
      'platform.subscription_change': 1, 'platform.security_event': 1, 'platform.tenant': 1,
    });
    expect(await remaining(gone)).toBe(0);
    expect(await remaining(kept)).toBe(8);
  }));

  it('copies tables marked erp:retain to the retention store first — the money trail outlives the tenant', () => rolledBack(async () => {
    const t = await seedTenant('soft_deleted');
    expect((await hardDeleteTenant(db, t)).retained).toEqual({ 'platform.subscription_change': 1 });
    const { rows } = await db.query('SELECT source_table, row FROM platform.retained_record WHERE source_tenant_id = $1', [t]);
    expect(rows).toEqual([{ source_table: 'platform.subscription_change', row: expect.objectContaining({ proration: 12.5, currency: 'EUR' }) }]);
  }));

  it('covers a table added after this code was written: the list comes from metadata', () => rolledBack(async () => {
    await db.query('CREATE TABLE hr.t_new (id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES platform.tenant (id))');
    const t = await seedTenant('soft_deleted');
    await db.query('INSERT INTO hr.t_new VALUES ($1, $2)', [randomUUID(), t]);
    expect((await hardDeleteTenant(db, t)).deleted['hr.t_new']).toBe(1);
  }));

  it('refuses a tenant that is not soft-deleted', () => rolledBack(async () => {
    for (const status of ['active', 'suspended']) {
      const t = await seedTenant(status);
      await db.query('SAVEPOINT s');
      await expect(hardDeleteTenant(db, t)).rejects.toBeInstanceOf(HardDeleteError);
      await db.query('ROLLBACK TO SAVEPOINT s');
      expect(await remaining(t)).toBe(8);
    }
  }));
});
