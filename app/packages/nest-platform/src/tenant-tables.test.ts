import { connect, urls } from '@erp/testing';
import type { Client } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { tenantTables } from './tenant-tables';

let app: Client;
beforeAll(async () => { app = await connect(urls.app); });
afterAll(async () => { await app?.end(); });

it('lists every tenant_id table, parents before children, as erp_app', async () => {
  const tables = await tenantTables(app);
  expect(tables).toEqual(expect.arrayContaining(['platform.role', 'platform.role_permission', 'platform.user_role']));
  expect(tables).not.toContain('platform.tenant'); // keyed by id, not tenant_id
  expect(tables.indexOf('platform.role')).toBeLessThan(tables.indexOf('platform.role_permission'));
  expect(tables.indexOf('platform.role')).toBeLessThan(tables.indexOf('platform.user_role'));
});

it('orders by foreign key, not by name', async () => {
  const migrator = await connect(urls.migrator);
  try {
    await migrator.query('BEGIN');
    // a_child sorts first by name but references z_parent, so it must come after it.
    await migrator.query('CREATE TABLE hr.z_parent (id uuid PRIMARY KEY, tenant_id uuid NOT NULL)');
    await migrator.query('CREATE TABLE hr.a_child (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, p uuid REFERENCES hr.z_parent)');
    const tables = await tenantTables(migrator);
    expect(tables).toEqual(expect.arrayContaining(['hr.z_parent', 'hr.a_child']));
    expect(tables.indexOf('hr.z_parent')).toBeLessThan(tables.indexOf('hr.a_child'));
  } finally {
    await migrator.query('ROLLBACK');
    await migrator.end();
  }
});
