import { randomUUID } from 'node:crypto';
import { connect, urls } from '@erp/testing';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ManifestError, syncManifest } from './manifest-sync';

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

  it('a module declares only its own codes, each once', () => rolledBack(async () => {
    const [a, b] = [code(), code()];
    expect(await fails({ ...manifest(a, [['x']]), permissions: [`${b}.x.read`] })).toBe(`${b}.x.read is not in module ${a}`);
    expect(await fails(manifest(a, [['x'], ['x']]))).toBe(`${a}.x is declared twice`);
  }));
});
