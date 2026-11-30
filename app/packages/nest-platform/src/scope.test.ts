import { randomUUID } from 'node:crypto';
import type { ErpContext, Scope } from '@erp/contracts';
import { connect, urls } from '@erp/testing';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pgSchema, text, uuid } from 'drizzle-orm/pg-core';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scopeFilter, type ScopeTarget } from './scope';

// Real SQL against throwaway tables in the hr schema, created and rolled back inside one
// transaction (as the schema owner: erp_app cannot create tables). HR's real tables do not
// exist yet; this checks the predicate itself.

let db: Client;
beforeAll(async () => { db = await connect(urls.migrator); });
afterAll(async () => { await db?.end(); });

const hr = pgSchema('hr');
const depts = hr.table('t_dept', { id: uuid('id'), parentId: uuid('parent_id') });
const records = hr.table('t_record', {
  tenantId: uuid('tenant_id'), dept: text('dept'), departmentId: uuid('department_id'), employeeId: uuid('employee_id'),
});
const target: ScopeTarget = {
  employee: records.employeeId, department: records.departmentId,
  departments: { table: depts, id: depts.id, parent: depts.parentId },
};

// Tree: root → a → a1, root → b, plus a cycle x ⇄ y. One record per department.
const ids = Object.fromEntries(['root', 'a', 'a1', 'b', 'x', 'y', 'me', 'other'].map((k) => [k, randomUUID()]));
const tenantId = randomUUID();

const ctx = (scope: Scope | null, extra: { departmentId?: string; employeeId?: string } = {}): ErpContext => ({
  v: 1, requestId: 'r', issuedAt: 0, expiresAt: 1, subject: { userId: 'u', username: 'u' },
  tenant: {
    tenantId, isolationMode: 'shared', status: 'active', features: [],
    permissions: scope ? ['hr.leave.read'] : [], scopes: scope ? { 'hr.leave.read': scope } : {}, ...extra,
  },
});

/** Department codes of the records the filter lets through, sorted. */
async function visible(c: ErpContext) {
  const rows = await drizzle(db).select({ dept: records.dept }).from(records)
    .where(and(eq(records.tenantId, tenantId), scopeFilter(c, 'hr.leave.read', target)))
    .orderBy(records.dept);
  return rows.map((r) => r.dept);
}

async function inTables(fn: () => Promise<void>) {
  await db.query('BEGIN');
  try {
    await db.query('CREATE TABLE hr.t_dept (id uuid PRIMARY KEY, parent_id uuid)');
    await db.query('CREATE TABLE hr.t_record (tenant_id uuid, dept text, department_id uuid, employee_id uuid)');
    for (const [k, parent] of [['root', null], ['a', 'root'], ['a1', 'a'], ['b', 'root'], ['x', 'y'], ['y', 'x']] as const) {
      await db.query('INSERT INTO hr.t_dept VALUES ($1, $2)', [ids[k], parent && ids[parent]]);
      await db.query('INSERT INTO hr.t_record VALUES ($1, $2, $3, $4)', [tenantId, k, ids[k], k === 'a1' ? ids.me : ids.other]);
    }
    await fn();
  } finally {
    await db.query('ROLLBACK');
  }
}

describe('scopeFilter', () => {
  it('tenant scope sees everything; department scope sees its subtree; self sees own records', () => inTables(async () => {
    expect(await visible(ctx('tenant'))).toEqual(['a', 'a1', 'b', 'root', 'x', 'y']);
    expect(await visible(ctx('department', { departmentId: ids.a }))).toEqual(['a', 'a1']);
    expect(await visible(ctx('department', { departmentId: ids.root }))).toEqual(['a', 'a1', 'b', 'root']);
    expect(await visible(ctx('self', { employeeId: ids.me }))).toEqual(['a1']);
  }));

  it('a cycle in the department tree ends the walk', () => inTables(async () => {
    expect(await visible(ctx('department', { departmentId: ids.x }))).toEqual(['x', 'y']);
  }));

  it('fails closed: no permission, no scope, or the id a scope needs is missing', () => inTables(async () => {
    expect(await visible(ctx(null))).toEqual([]);
    expect(await visible(ctx('department'))).toEqual([]); // HR has not set departmentId
    expect(await visible(ctx('self'))).toEqual([]); // nor employeeId
    const noScope = ctx('tenant');
    noScope.tenant!.scopes = {};
    expect(await visible(noScope)).toEqual([]);
    const platform: ErpContext = { ...ctx('tenant'), tenant: undefined, platform: { roles: ['super-admin'] } };
    expect(await visible(platform)).toEqual([]);
  }));
});
