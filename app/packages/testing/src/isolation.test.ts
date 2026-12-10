import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asTenant, connect, urls } from './index';

// Needs the dev database with migrations applied (app/README.md). It does not skip
// when the database is missing: a skipped isolation test reads as a passing one.

let app: Client;
let migrator: Client;
const A = randomUUID();
const B = randomUUID();

async function seed(tenantId: string, name: string) {
  await asTenant(migrator, tenantId, async () => {
    await migrator.query('INSERT INTO platform.tenant (id, name) VALUES ($1, $2)', [tenantId, name]);
    const { rows } = await migrator.query(
      "INSERT INTO platform.role (tenant_id, name) VALUES ($1, 'Manager') RETURNING id",
      [tenantId],
    );
    await migrator.query(
      "INSERT INTO platform.role_permission (tenant_id, role_id, permission) VALUES ($1, $2, 'hr.employee.read')",
      [tenantId, rows[0].id],
    );
  });
}

beforeAll(async () => {
  app = await connect(urls.app);
  migrator = await connect(urls.migrator);
  await seed(A, 'tenant-a');
  await seed(B, 'tenant-b'); // same role name as A: UNIQUE is per tenant
});

afterAll(async () => {
  for (const t of [A, B]) {
    await asTenant(migrator, t, async () => {
      await migrator.query('DELETE FROM platform.role WHERE tenant_id = $1', [t]);
      await migrator.query('DELETE FROM platform.tenant WHERE id = $1', [t]);
    });
  }
  await app?.end();
  await migrator?.end();
});

describe('database roles', () => {
  it('connects as erp_app, which is neither superuser nor BYPASSRLS', async () => {
    const { rows } = await app.query(
      'SELECT current_user AS u, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
    );
    expect(rows[0]).toEqual({ u: 'erp_app', rolsuper: false, rolbypassrls: false });
  });

  it('erp_app cannot create tables', async () => {
    await expect(app.query('CREATE TABLE platform.x (id int)')).rejects.toThrow();
  });
});

describe('cross-tenant isolation', () => {
  it('a tenant sees only its own rows', async () => {
    const rows = await asTenant(app, A, async () => (await app.query('SELECT tenant_id FROM platform.role')).rows);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenant_id === A)).toBe(true);
  });

  it('reading another tenant by id returns nothing', async () => {
    const rows = await asTenant(app, A, async () =>
      (await app.query('SELECT * FROM platform.tenant WHERE id = $1', [B])).rows,
    );
    expect(rows).toEqual([]);
  });

  it('no tenant context sees no rows', async () => {
    const rows = await asTenant(app, null, async () => (await app.query('SELECT * FROM platform.role')).rows);
    expect(rows).toEqual([]);
  });

  it('SET LOCAL does not leak into the next transaction on the same connection', async () => {
    await asTenant(app, A, async () => app.query('SELECT 1'));
    // Same physical connection, as under PgBouncer transaction pooling.
    const rows = await asTenant(app, null, async () => (await app.query('SELECT * FROM platform.role')).rows);
    expect(rows).toEqual([]);
  });

  it('cannot insert a row for another tenant', async () => {
    await expect(
      asTenant(app, A, async () => app.query("INSERT INTO platform.role (tenant_id, name) VALUES ($1, 'Evil')", [B])),
    ).rejects.toMatchObject({ code: '42501' }); // RLS WITH CHECK violation
  });

  it('cannot update or delete another tenant\'s rows', async () => {
    const counts = await asTenant(app, A, async () => [
      (await app.query("UPDATE platform.role SET name = 'Hijacked' WHERE tenant_id = $1", [B])).rowCount,
      (await app.query('DELETE FROM platform.role_permission WHERE tenant_id = $1', [B])).rowCount,
    ]);
    expect(counts).toEqual([0, 0]);
  });

  it('cannot attach its row to another tenant\'s role', async () => {
    const roleB = await asTenant(migrator, B, async () =>
      (await migrator.query('SELECT id FROM platform.role WHERE tenant_id = $1', [B])).rows[0].id,
    );
    await expect(
      asTenant(app, A, async () => {
        // A known user of A, so only the role reference can fail.
        const user = randomUUID();
        await app.query("INSERT INTO platform.tenant_user (tenant_id, id, email, first_name, last_name) VALUES ($1, $2, $3, 'U', 'Ser')", [A, user, `${user}@a.test`]);
        await app.query("INSERT INTO platform.user_role (tenant_id, user_id, role_id, scope) VALUES ($1, $2, $3, 'tenant')", [A, user, roleB]);
      }),
    ).rejects.toMatchObject({ code: '23503' }); // foreign key violation
  });
});

describe('schema rules, read from catalog metadata', () => {
  // Every table with a tenant_id column, in every application schema — never a hardcoded list.
  const tenantTables = `
    SELECT c.oid, n.nspname || '.' || c.relname AS name, c.relrowsecurity, c.relforcerowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
    WHERE c.relkind = 'r' AND n.nspname IN ('platform', 'hr', 'billing', 'workflow')`;

  it('finds the tenant-scoped tables', async () => {
    const { rows } = await migrator.query(tenantTables);
    expect(rows.map((r) => r.name)).toEqual(expect.arrayContaining(['platform.role', 'platform.user_role', 'workflow.request']));
  });

  it('every tenant-scoped table has RLS enabled and forced', async () => {
    const { rows } = await migrator.query(`${tenantTables} AND NOT (c.relrowsecurity AND c.relforcerowsecurity)`);
    expect(rows.map((r) => r.name)).toEqual([]);
  });

  it('rejects a permission outside the module.resource.action convention', async () => {
    const insert = asTenant(app, A, async () => {
      const role = (await app.query('SELECT id FROM platform.role LIMIT 1')).rows[0].id;
      return app.query("INSERT INTO platform.role_permission (tenant_id, role_id, permission) VALUES ($1, $2, 'HR.employee')", [A, role]);
    });
    await expect(insert).rejects.toMatchObject({ code: '23514' }); // check violation
  });

  it('tenant_id leads an index and is not part of the primary key', async () => {
    const { rows } = await migrator.query(`
      SELECT t.name FROM (${tenantTables}) t
      WHERE NOT EXISTS (
          SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
          WHERE i.indrelid = t.oid AND a.attname = 'tenant_id')
         OR EXISTS (
          SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
          WHERE i.indrelid = t.oid AND i.indisprimary AND a.attname = 'tenant_id')`);
    expect(rows.map((r) => r.name)).toEqual([]);
  });
});
