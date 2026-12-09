import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asTenant, connect, urls } from '@erp/testing';

// Against the dev database as erp_app (never the owner): the workflow tables force RLS and keep tenants apart.

let app: Client;
let migrator: Client;
const [A, B] = [randomUUID(), randomUUID()];

beforeAll(async () => {
  app = await connect(urls.app);
  migrator = await connect(urls.migrator);
  for (const id of [A, B]) await asTenant(migrator, id, () => migrator.query('INSERT INTO platform.tenant (id, name) VALUES ($1, $2)', [id, 'workflow-test']));
});

afterAll(async () => {
  for (const t of [A, B]) {
    await asTenant(migrator, t, () => migrator.query('DELETE FROM workflow.definition WHERE tenant_id = $1', [t]));
    await asTenant(migrator, t, () => migrator.query('DELETE FROM platform.tenant WHERE id = $1', [t]));
  }
  await app?.end();
  await migrator?.end();
});

const insertDef = (tenantId: string) =>
  app.query("INSERT INTO workflow.definition (tenant_id, document_type, name) VALUES ($1, 'hr.leave', 'x')", [tenantId]);

describe('workflow schema', () => {
  it('every workflow table forces RLS and erp_app cannot bypass it', async () => {
    const { rows } = await app.query(`SELECT c.relname, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'workflow' AND c.relkind = 'r' AND c.relname <> 'schema_migrations' ORDER BY 1`);
    expect(rows).toEqual(['assignment', 'decision', 'definition', 'request', 'version'].map((relname) => ({ relname, relforcerowsecurity: true })));
    const { rows: [role] } = await app.query('SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user');
    expect(role).toEqual({ rolbypassrls: false, rolsuper: false });
  });

  it('refuses a row for another tenant and hides one from another tenant', async () => {
    await expect(asTenant(app, A, () => insertDef(B))).rejects.toThrow(/row-level security/);
    await asTenant(app, A, () => insertDef(A));
    const seen = await asTenant(app, B, () => app.query('SELECT 1 FROM workflow.definition'));
    expect(seen.rows).toEqual([]);
    const own = await asTenant(app, A, () => app.query('SELECT 1 FROM workflow.definition'));
    expect(own.rows).toHaveLength(1);
  });
});
