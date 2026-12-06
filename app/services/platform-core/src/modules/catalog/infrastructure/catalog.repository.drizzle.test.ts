import { randomUUID } from 'node:crypto';
import { connect, urls } from '@erp/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { TxHandle } from '@erp/contracts';
import { type Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { catalogApi } from '../application/catalog-api';
import { DrizzleCatalogRepository, syncManifestOn } from './catalog.repository.drizzle';

// CatalogApi over a manifest synced in a transaction that is rolled back (as erp_migrator).
let db: Client;
beforeAll(async () => { db = await connect(urls.migrator); });
afterAll(async () => { await db?.end(); });

describe('CatalogApi (Drizzle)', () => {
  it('reads back what a manifest registered', async () => {
    const m = `m${randomUUID().slice(0, 8)}`;
    await db.query('BEGIN');
    try {
      await syncManifestOn(db, {
        module: m, name: 'HR',
        features: [{ code: `${m}.payroll`, name: 'Payroll', requires: [`${m}.employee`] }, { code: `${m}.employee`, name: 'Employees' }],
        permissions: [`${m}.employee.read`, `${m}.payroll.read`],
        navigation: [
          { code: 'pay', label: 'Pay', route: '/pay', feature: `${m}.payroll`, permission: `${m}.payroll.read` },
          { code: 'emp', label: 'Emp', route: '/emp', feature: `${m}.employee`, permission: `${m}.employee.read` },
        ],
        roles: [{ name: `${m} Viewer`, permissions: [`${m}.payroll.read`, `${m}.employee.read`] }],
      });
      await syncManifestOn(db, { module: m, name: 'HR', features: [{ code: `${m}.employee`, name: 'Employees' }, { code: `${m}.payroll`, name: 'Payroll', requires: [`${m}.employee`] }], permissions: [`${m}.employee.read`] });
      const api = catalogApi(new DrizzleCatalogRepository(drizzle(db)));

      const ours = (await api.features()).filter((f) => f.code.startsWith(`${m}.`));
      expect(ours.every((f) => /^[0-9a-f-]{36}$/.test(f.id))).toBe(true);
      expect(ours.map(({ id: _, ...f }) => f)).toEqual([
        { code: `${m}.employee`, name: 'Employees', status: 'active', requires: [] },
        { code: `${m}.payroll`, name: 'Payroll', status: 'active', requires: [`${m}.employee`] },
      ]);
      expect((await api.modules()).find((x) => x.code === m)?.features.map((f) => f.code)).toEqual([`${m}.employee`, `${m}.payroll`]);
      // payroll.read was deprecated by the second sync; unknown codes are not permissions.
      expect(await api.activePermissions([`${m}.payroll.read`, `${m}.employee.read`, `${m}.nope.read`])).toEqual([`${m}.employee.read`]);
      expect(await api.activePermissions([])).toEqual([]);
      const all = await api.activePermissions();
      expect(all).toContain(`${m}.employee.read`);
      expect(all).not.toContain(`${m}.payroll.read`);
      // The second manifest declares no menu and no roles: both are replaced, i.e. emptied.
      expect((await api.navigationItems()).filter((n) => n.module === m)).toEqual([]);
      expect((await api.systemRoles()).filter((r) => r.name.startsWith(m))).toEqual([]);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('lists the menu in manifest order and role templates with sorted permissions', async () => {
    const m = `m${randomUUID().slice(0, 8)}`;
    await db.query('BEGIN');
    try {
      await syncManifestOn(db, {
        module: m, name: 'HR',
        features: [{ code: `${m}.employee`, name: 'Employees' }],
        permissions: [`${m}.employee.read`, `${m}.employee.write`],
        navigation: [
          { code: 'zeta', label: 'Z', route: '/z', feature: `${m}.employee`, permission: `${m}.employee.read` },
          { code: 'alpha', label: 'A', route: '/a', feature: `${m}.employee`, permission: `${m}.employee.write` },
        ],
        roles: [{ name: `${m} Clerk`, permissions: [`${m}.employee.write`, `${m}.employee.read`] }],
      });
      const api = catalogApi(new DrizzleCatalogRepository(drizzle(db)));
      expect((await api.navigationItems()).filter((n) => n.module === m)).toEqual([
        { module: m, moduleLabel: 'HR', code: 'zeta', label: 'Z', route: '/z', permission: `${m}.employee.read`, feature: `${m}.employee` },
        { module: m, moduleLabel: 'HR', code: 'alpha', label: 'A', route: '/a', permission: `${m}.employee.write`, feature: `${m}.employee` },
      ]);
      expect((await api.systemRoles()).filter((r) => r.name.startsWith(m)))
        .toEqual([{ name: `${m} Clerk`, permissions: [`${m}.employee.read`, `${m}.employee.write`] }]);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('reads role templates on the given transaction, not on its own pool', async () => {
    const m = `m${randomUUID().slice(0, 8)}`;
    const pool = new Pool({ connectionString: urls.app, max: 1 });
    await db.query('BEGIN');
    try {
      await syncManifestOn(db, {
        module: m, name: 'HR', features: [{ code: `${m}.employee`, name: 'Employees' }], permissions: [`${m}.employee.read`],
        roles: [{ name: `${m} Clerk`, permissions: [`${m}.employee.read`] }],
      });
      const api = catalogApi(new DrizzleCatalogRepository(drizzle(pool)));
      const ours = (r: { name: string }[]) => r.filter((x) => x.name.startsWith(m));
      // Uncommitted, so only the transaction's own connection sees the template.
      expect(ours(await api.systemRoles())).toEqual([]);
      expect(ours(await api.systemRoles(db as unknown as TxHandle))).toEqual([{ name: `${m} Clerk`, permissions: [`${m}.employee.read`] }]);
    } finally {
      await db.query('ROLLBACK');
      await pool.end();
    }
  });
});
