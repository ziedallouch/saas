import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, urls } from '@erp/testing';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ManifestError } from '../modules/catalog/domain/manifest';
import { syncManifestOn as syncManifest } from '../modules/catalog/infrastructure/catalog.repository.drizzle';

// As erp_migrator, the role the deploy step runs as. Each test is rolled back.
let db: Client;
beforeAll(async () => { db = await connect(urls.migrator); });
afterAll(async () => { await db?.end(); });

async function rolledBack(fn: () => Promise<void>) {
  await db.query('BEGIN');
  try { await fn(); } finally { await db.query('ROLLBACK'); }
}

/** A failed sync aborts the transaction; a savepoint lets the test keep going. */
async function fails(manifest: unknown) {
  await db.query('SAVEPOINT s');
  try {
    await syncManifest(db, manifest);
    return null;
  } catch (e) {
    if (!(e instanceof ManifestError)) throw e;
    return e.message;
  } finally {
    await db.query('ROLLBACK TO SAVEPOINT s');
  }
}

const code = () => `m${randomUUID().slice(0, 8)}`;
const manifest = (m: string, features: [string, string[]?][], permissions: string[] = []) => ({
  module: m, name: m.toUpperCase(),
  features: features.map(([f, requires = []]) => ({ code: `${m}.${f}`, name: f, requires })),
  permissions: permissions.map((p) => `${m}.${p}`),
});
const status = async (table: string, c: string) => (await db.query(`SELECT status FROM platform.${table} WHERE code = $1`, [c])).rows[0]?.status;

describe('manifest migration step', () => {
  it('registers features, permissions and prerequisites — entitled to nobody — and is idempotent', () => rolledBack(async () => {
    const m = code();
    const hr = manifest(m, [['employee'], ['payroll', [`${m}.employee`]]], ['employee.read']);
    expect(await syncManifest(db, hr)).toEqual({
      module: m, added: [`${m}.employee`, `${m}.payroll`, `${m}.employee.read`], deprecated: [], reactivated: [],
    });
    const { rows } = await db.query(
      `SELECT f.code, r.code AS requires FROM platform.feature_prerequisite fp
       JOIN platform.feature f ON f.id = fp.feature_id JOIN platform.feature r ON r.id = fp.requires_feature_id
       WHERE f.code LIKE $1`, [`${m}.%`],
    );
    expect(rows).toEqual([{ code: `${m}.payroll`, requires: `${m}.employee` }]);
    const inPacks = await db.query('SELECT 1 FROM platform.pack_feature pf JOIN platform.feature f ON f.id = pf.feature_id WHERE f.code LIKE $1', [`${m}.%`]);
    expect(inPacks.rowCount).toBe(0);

    expect(await syncManifest(db, hr)).toEqual({ module: m, added: [], deprecated: [], reactivated: [] });
  }));

  it('deprecates what the manifest drops — never deletes — and reactivates it when it returns', () => rolledBack(async () => {
    const m = code();
    await syncManifest(db, manifest(m, [['employee'], ['leave']], ['leave.read']));
    expect(await syncManifest(db, manifest(m, [['employee']]))).toMatchObject({ deprecated: [`${m}.leave`, `${m}.leave.read`] });
    expect([await status('feature', `${m}.leave`), await status('permission', `${m}.leave.read`)]).toEqual(['deprecated', 'deprecated']);
    expect(await syncManifest(db, manifest(m, [['employee'], ['leave']], ['leave.read'])))
      .toMatchObject({ added: [], reactivated: [`${m}.leave`, `${m}.leave.read`] });
  }));

  it('fails at deploy on a missing or deprecated prerequisite, and changes nothing', () => rolledBack(async () => {
    const m = code();
    expect(await fails(manifest(m, [['payroll', [`${m}.employee`]]]))).toBe(`prerequisites missing or deprecated: ${m}.employee`);
    expect(await status('feature', `${m}.payroll`)).toBeUndefined();
  }));

  it('refuses to deprecate a feature another module still requires', () => rolledBack(async () => {
    const [a, b] = [code(), code()];
    await syncManifest(db, manifest(a, [['employee']]));
    await syncManifest(db, manifest(b, [['payroll', [`${a}.employee`]]]));
    expect(await fails(manifest(a, []))).toBe(`still required: ${b}.payroll → ${a}.employee`);
  }));

  it('refuses a prerequisite cycle, within a module or across modules', () => rolledBack(async () => {
    const [a, b] = [code(), code()];
    expect(await fails(manifest(a, [['x', [`${a}.y`]], ['y', [`${a}.x`]]]))).toBe(`prerequisite cycle through: ${a}.x, ${a}.y`);
    await syncManifest(db, manifest(a, [['x']]));
    await syncManifest(db, manifest(b, [['y', [`${a}.x`]]]));
    // The message lists codes sorted; a and b are random, so sort the expectation too.
    expect(await fails(manifest(a, [['x', [`${b}.y`]]]))).toBe(`prerequisite cycle through: ${[`${a}.x`, `${b}.y`].sort().join(', ')}`);
  }));

  it('stores the menu in manifest order and replaces it on the next sync', () => rolledBack(async () => {
    const m = code();
    const item = (c: string, f: string) => ({ code: c, label: c, route: `/${c}`, feature: `${m}.${f}`, permission: `${m}.${f}.read` });
    const base = { ...manifest(m, [['employee'], ['leave']], ['employee.read', 'leave.read']) };
    const items = async () => (await db.query(
      'SELECT n.code FROM platform.navigation_item n JOIN platform.module mo ON mo.id = n.module_id WHERE mo.code = $1 ORDER BY n.position', [m],
    )).rows.map((r) => r.code);
    await syncManifest(db, { ...base, navigation: [item('zeta', 'leave'), item('alpha', 'employee')] });
    expect(await items()).toEqual(['zeta', 'alpha']);
    await syncManifest(db, { ...base, navigation: [item('alpha', 'employee')] });
    expect(await items()).toEqual(['alpha']);
  }));

  it('a menu item must name a feature and a permission of its own manifest', () => rolledBack(async () => {
    const m = code();
    const nav = (feature: string, permission: string) => ({
      ...manifest(m, [['employee']], ['employee.read']),
      navigation: [{ code: 'x', label: 'X', route: '/x', feature: `${m}.${feature}`, permission: `${m}.${permission}` }],
    });
    expect(await fails(nav('payroll', 'employee.read'))).toBe(`navigation x: ${m}.payroll is not a feature of this manifest`);
    expect(await fails(nav('employee', 'payroll.read'))).toBe(`navigation x: ${m}.payroll.read is not a permission of this manifest`);
  }));

  it('a module declares only its own codes, each once', () => rolledBack(async () => {
    const [a, b] = [code(), code()];
    expect(await fails({ ...manifest(a, [['x']]), permissions: [`${b}.x.read`] })).toBe(`${b}.x.read is not in module ${a}`);
    expect(await fails(manifest(a, [['x'], ['x']]))).toBe(`${a}.x is declared twice`);
  }));

  it('stores default role templates, replaces them on the next sync, and checks them', () => rolledBack(async () => {
    const [a, b] = [code(), code()];
    const withRoles = (m: string, roles: { name: string; permissions: string[] }[]) => ({ ...manifest(m, [['x']], ['x.read', 'x.write']), roles });
    const templates = async (m: string) => (await db.query(
      `SELECT s.name, s.permissions FROM platform.system_role s JOIN platform.module m ON m.id = s.module_id
       WHERE m.code = $1 ORDER BY s.position`, [m],
    )).rows;

    await syncManifest(db, withRoles(a, [{ name: `${a} Clerk`, permissions: [`${a}.x.write`, `${a}.x.read`] }]));
    expect(await templates(a)).toEqual([{ name: `${a} Clerk`, permissions: [`${a}.x.read`, `${a}.x.write`] }]);
    await syncManifest(db, withRoles(a, [{ name: `${a} Viewer`, permissions: [`${a}.x.read`] }]));
    expect(await templates(a)).toEqual([{ name: `${a} Viewer`, permissions: [`${a}.x.read`] }]);

    expect(await fails(withRoles(b, [{ name: 'R', permissions: [`${b}.x.delete`] }]))).toBe(`role R: ${b}.x.delete is not a permission of this manifest`);
    expect(await fails(withRoles(b, [{ name: 'R', permissions: [`${b}.x.read`] }, { name: 'R', permissions: [`${b}.x.read`] }]))).toBe('role R is declared twice');
    expect(await fails(withRoles(b, [{ name: `${a} Viewer`, permissions: [`${b}.x.read`] }]))).toBe(`role names already declared: ${a} Viewer (${a})`);
  }));

  it('the HR manifest passes the deploy step', () => rolledBack(async () => {
    const hr = JSON.parse(readFileSync(join(__dirname, '../modules/hr/manifest.json'), 'utf8'));
    const report = await syncManifest(db, hr);
    expect(report.module).toBe('hr');
    expect(await status('feature', 'hr.attendance')).toBe('active');
    const roles = (await db.query(
      "SELECT s.name FROM platform.system_role s JOIN platform.module m ON m.id = s.module_id WHERE m.code = 'hr' ORDER BY s.position",
    )).rows.map((r) => r.name);
    expect(roles).toEqual(['HR Manager', 'HR Employee']);
  }));
});
