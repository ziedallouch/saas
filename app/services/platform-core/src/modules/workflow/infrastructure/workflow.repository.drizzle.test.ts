import { randomUUID } from 'node:crypto';
import { Pool, type Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ErpContext, TxHandle } from '@erp/contracts';
import { TenantConnectionProvider } from '@erp/nest-platform';
import { asTenant, connect, urls } from '@erp/testing';
import { TenantTxAdapter } from '../../../shared/infrastructure/tenant-tx.adapter';
import { WorkflowConflict } from '../domain/flow';
import { defaultGraph } from '../domain/graph';
import { DrizzleWorkflowRepository } from './workflow.repository.drizzle';

// Against the dev database as erp_app (never the owner): the workflow tables force RLS and keep tenants apart.

const pool = new Pool({ connectionString: urls.app, max: 4 });
const tenantTx = new TenantTxAdapter(new TenantConnectionProvider(pool));
const repo = new DrizzleWorkflowRepository();
const G = defaultGraph();
const run = <T>(tenantId: string, fn: (tx: TxHandle) => Promise<T>) => tenantTx.run({
  v: 1, requestId: 'r', issuedAt: 0, expiresAt: 1, subject: { userId: 'u', username: 'u' },
  tenant: { tenantId, isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {} },
} as ErpContext, fn);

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
    for (const table of ['decision', 'request', 'assignment', 'version', 'definition'])
      await asTenant(migrator, t, () => migrator.query(`DELETE FROM workflow.${table} WHERE tenant_id = $1`, [t]));
    await asTenant(migrator, t, () => migrator.query('DELETE FROM platform.tenant WHERE id = $1', [t]));
  }
  await pool.end();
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

describe('workflow repository', () => {
  it('publish numbers versions 1, 2 and clears the draft', async () => {
    const out = await run(A, async (tx) => {
      const id = await repo.insertDefinition(tx, { documentType: 'hr.leave', name: 'pub', draft: G });
      const one = await repo.publish(tx, id, G, randomUUID());
      const two = await repo.publish(tx, id, G, randomUUID());
      const [d] = (await repo.definitions(tx, 'hr.leave')).filter((x) => x.id === id);
      return { one, two, d, v: await repo.version(tx, two.versionId) };
    });
    expect([out.one.number, out.two.number]).toEqual([1, 2]);
    expect(out.d.draft).toBeNull();
    expect(out.d.latest).toEqual(out.two);
    expect(out.v?.number).toBe(2);
  });

  it('ensureDefault twice leaves one definition and one assignment', async () => {
    const out = await run(A, async (tx) => {
      await repo.ensureDefault(tx, 'hr.x', G, null);
      await repo.ensureDefault(tx, 'hr.x', G, null);
      return { defs: await repo.definitions(tx, 'hr.x'), as: await repo.assignments(tx, 'hr.x') };
    });
    expect(out.defs).toHaveLength(1);
    expect(out.defs[0].latest?.number).toBe(1);
    expect(out.as).toEqual([{ departmentId: null, definitionId: out.defs[0].id }]);
  });

  it('ensureDefault does not bring back a tenant-wide assignment the admin removed', async () => {
    const as = await run(A, async (tx) => {
      await repo.ensureDefault(tx, 'hr.r', G, null);
      await repo.assign(tx, 'hr.r', null, null);
      await repo.ensureDefault(tx, 'hr.r', G, null);
      return repo.assignments(tx, 'hr.r');
    });
    expect(as).toEqual([]);
  });

  it('move with a stale revision returns false; one request per document', async () => {
    await run(A, async (tx) => {
      await repo.ensureDefault(tx, 'hr.m', G, null);
      const [d] = await repo.definitions(tx, 'hr.m');
      const r = { documentType: 'hr.m', documentId: randomUUID(), versionId: d.latest!.versionId, requesterEmployeeId: randomUUID(), filedBy: null, status: 'in_progress' as const, level: 'l1' };
      const id = await repo.insertRequest(tx, r);
      expect(await repo.move(tx, id, 0, { status: 'approved', level: null })).toBe(true);
      expect(await repo.move(tx, id, 0, { status: 'refused', level: null })).toBe(false);
      const row = await repo.lockRequestById(tx, id);
      expect([row?.status, row?.revision]).toEqual(['approved', 1]);
      await repo.insertDecision(tx, { requestId: id, revision: 1, level: 'l1', state: 'approved', action: 'choose', actor: null, comment: null });
      expect(await repo.decisions(tx, [id])).toHaveLength(1);
      expect(await repo.decisions(tx, [])).toEqual([]);
      await expect(repo.insertRequest(tx, r)).rejects.toBeInstanceOf(WorkflowConflict);
    });
  });

  it('decisions written in one transaction come back in the order written', async () => {
    await run(A, async (tx) => {
      await repo.ensureDefault(tx, 'hr.o', G, null);
      const [d] = await repo.definitions(tx, 'hr.o');
      const id = await repo.insertRequest(tx, { documentType: 'hr.o', documentId: randomUUID(), versionId: d.latest!.versionId, requesterEmployeeId: randomUUID(), filedBy: null, status: 'in_progress', level: 'l1' });
      const states = Array.from({ length: 8 }, (_, i) => `s${i}`); // with now() they would tie and sort by random id
      for (const state of states) await repo.insertDecision(tx, { requestId: id, revision: 0, level: 'l1', state, action: 'choose', actor: null, comment: null });
      expect((await repo.decisions(tx, [id])).map((h) => h.state)).toEqual(states);
    });
  });

  it.each([['tenant-wide', null], ['one department', randomUUID()]])('assign %s twice keeps one row, the second definition; null removes it', async (_n, dept) => {
    const out = await run(A, async (tx) => {
      const d1 = await repo.insertDefinition(tx, { documentType: 'hr.a', name: `a1-${dept}`, draft: G });
      const d2 = await repo.insertDefinition(tx, { documentType: 'hr.a', name: `a2-${dept}`, draft: G });
      await repo.assign(tx, 'hr.a', dept, d1);
      await repo.assign(tx, 'hr.a', dept, d2);
      const after = (await repo.assignments(tx, 'hr.a')).filter((a) => a.departmentId === dept);
      await repo.assign(tx, 'hr.a', dept, null);
      const removed = (await repo.assignments(tx, 'hr.a')).filter((a) => a.departmentId === dept);
      return { after, d2, removed };
    });
    expect(out.after).toEqual([{ departmentId: dept, definitionId: out.d2 }]);
    expect(out.removed).toEqual([]);
  });

  it('lockDefinition returns the draft; a draft save waits for the lock', async () => {
    const id = await run(A, (tx) => repo.insertDefinition(tx, { documentType: 'hr.leave', name: 'locked', draft: G }));
    let release!: () => void;
    const held = new Promise<void>((ok) => { release = ok; });
    let saved = false;
    const holder = run(A, async (tx) => {
      expect(await repo.lockDefinition(tx, id)).toEqual({ id, documentType: 'hr.leave', draft: G });
      await held;
      expect(saved).toBe(false); // the save is blocked behind the lock
    });
    await new Promise((ok) => setTimeout(ok, 50));
    const save = run(A, (tx) => repo.setDraft(tx, id, null)).then((r) => { saved = true; return r; });
    await new Promise((ok) => setTimeout(ok, 150));
    release();
    await holder;
    expect(await save).toBe(true);
  });

  it('another tenant sees none of it', async () => {
    const seen = await run(B, (tx) => repo.definitions(tx));
    expect(seen).toEqual([]);
    const [d] = await run(A, (tx) => repo.definitions(tx));
    expect(await run(B, (tx) => repo.lockDefinition(tx, d.id))).toBeUndefined();
  });
});
