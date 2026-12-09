import type { ErpContext, PeopleDirectory, TenancyApi, TenantLogin, TxHandle } from '@erp/contracts';
import type { CacheBuster } from '../../../shared/cache-buster';
import { apiError } from '../../../shared/errors';
import type { TenantTx } from '../../../shared/tenant-tx';
import {
  assertAcyclic, assertContractDates, assertEmployed, assertEmployment, type Contract, type ContractType, type Department,
  type Employee, HrConflict, HrInvalid,
} from '../domain/hr';
import type { EmployeeChanges, HrRepository, NewEmployee } from './hr.repository';

// HR slice 1 (feature hr.employee). Every read and write is scoped twice: RLS (tenant) and the
// permission's scope (self / department subtree / tenant). A row outside the read or write scope
// answers 404, as if it did not exist; a write that would land outside the write scope answers 403.

export interface Departments {
  list(ctx: ErpContext): Promise<Department[]>;
  create(ctx: ErpContext, d: DepartmentFields): Promise<Department>;
  update(ctx: ErpContext, id: string, d: Partial<DepartmentFields>): Promise<Department>;
  remove(ctx: ErpContext, id: string): Promise<void>;
}
export type DepartmentFields = { name: string; parentId: string | null; managerId?: string | null };
export const DEPARTMENTS = Symbol('DEPARTMENTS');

export interface Employees {
  list(ctx: ErpContext): Promise<Employee[]>;
  get(ctx: ErpContext, id: string): Promise<Employee>;
  create(ctx: ErpContext, e: NewEmployee): Promise<Employee>;
  update(ctx: ErpContext, id: string, e: EmployeeChanges): Promise<Employee>;
  contracts(ctx: ErpContext, id: string): Promise<Contract[]>;
  addContract(ctx: ErpContext, id: string, c: { type: ContractType; startDate: string; endDate: string | null }): Promise<Contract>;
  /** The caller's own record: the self-access rule, which needs no permission beyond the feature. */
  me(ctx: ErpContext): Promise<Employee>;
  /** The tenant's sign-in accounts an employee record can be linked to (the employee dialog's picker). */
  logins(ctx: ErpContext): Promise<TenantLogin[]>;
}
export const EMPLOYEES = Symbol('EMPLOYEES');

const SELF_LOCKED = ['departmentId', 'userId', 'status', 'managerId'] as const;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const notFound = (what: string) => apiError(404, 'NOT_FOUND', `${what} not found`);
export const outOfScope = (permission: string) => apiError(403, 'PERMISSION_DENIED', `the result would be outside your ${permission} scope`);

/**
 * The caller's active employee id (`self`), and their own record whatever its status (`own`): someone who left is
 * still "own", so they cannot act on their own records through a scope.
 */
export async function callerIds(hr: HrRepository, tx: TxHandle, ctx: ErpContext) {
  if (!UUID.test(ctx.subject.userId)) return { self: null, own: null };
  const self = (await hr.whoIs(tx, ctx.subject.userId))?.employeeId ?? null;
  return { self, own: self ?? (await hr.employeeByUser(tx, ctx.subject.userId))?.id ?? null };
}
export type CallerIds = Awaited<ReturnType<typeof callerIds>>;

/** Runs a tenant transaction; a domain refusal leaves as 409 or 400 with the rule's message. */
export const runner = (tenantTx: TenantTx) => <T>(ctx: ErpContext, fn: (tx: TxHandle) => Promise<T>): Promise<T> =>
  tenantTx.run(ctx, fn).catch((e) => {
    if (e instanceof HrConflict) throw apiError(409, 'CONFLICT', e.message);
    if (e instanceof HrInvalid) throw apiError(400, 'INVALID_REQUEST', e.message);
    throw e;
  });

export function departments(tenantTx: TenantTx, repo: HrRepository): Departments {
  const run = runner(tenantTx);
  const read = (ctx: ErpContext) => ({ ctx, permission: 'hr.department.read' });
  const write = (ctx: ErpContext) => ({ ctx, permission: 'hr.department.write' });

  const writable = async (tx: TxHandle, ctx: ErpContext, id: string) => {
    const [d] = await repo.departments(tx, write(ctx), id);
    if (!d) throw notFound('department');
    return d;
  };
  const stillWritable = async (tx: TxHandle, ctx: ErpContext, id: string) => {
    const [d] = await repo.departments(tx, write(ctx), id);
    if (!d) throw outOfScope('hr.department.write');
    return d;
  };
  /**
   * A new parent must itself be writable, else it reads as not found (leaks nothing); the top level
   * needs tenant scope. Without this a department-scoped writer could move their own scope root.
   */
  const assertParent = async (tx: TxHandle, ctx: ErpContext, parentId: string | null | undefined) => {
    if (parentId === undefined) return;
    if (parentId === null) {
      if (ctx.tenant?.scopes['hr.department.write'] !== 'tenant') throw apiError(403, 'PERMISSION_DENIED', 'a top-level department needs tenant scope on hr.department.write');
    } else if (!(await repo.departments(tx, write(ctx), parentId)).length) {
      throw new HrInvalid('parent department not found');
    }
  };

  /**
   * The manager confirms and overrides planning over the whole subtree, so naming one needs tenant scope
   * (a department-scoped writer could otherwise make themselves the head of their own scope).
   */
  const setManager = async (tx: TxHandle, ctx: ErpContext, id: string, managerId: string | null | undefined) => {
    if (managerId === undefined) return;
    if (ctx.tenant?.scopes['hr.department.write'] !== 'tenant') throw apiError(403, 'PERMISSION_DENIED', 'naming a department manager needs tenant scope on hr.department.write');
    await repo.setDepartmentManager(tx, id, managerId);
  };

  return {
    list: (ctx) => run(ctx, (tx) => repo.departments(tx, read(ctx))),

    create: (ctx, { managerId, ...d }) => run(ctx, async (tx) => {
      await assertParent(tx, ctx, d.parentId);
      const id = await repo.insertDepartment(tx, d);
      await setManager(tx, ctx, id, managerId ?? undefined);
      return stillWritable(tx, ctx, id);
    }),

    update: (ctx, id, { managerId, ...d }) => run(ctx, async (tx) => {
      await writable(tx, ctx, id);
      await setManager(tx, ctx, id, managerId);
      await assertParent(tx, ctx, d.parentId);
      if (d.parentId) assertAcyclic(id, d.parentId, await repo.lockDepartmentTree(tx), 'the department');
      await repo.updateDepartment(tx, id, d);
      return stillWritable(tx, ctx, id);
    }),

    remove: (ctx, id) => run(ctx, async (tx) => {
      await writable(tx, ctx, id);
      await repo.deleteDepartment(tx, id);
    }),
  };
}

export function employees(tenantTx: TenantTx, repo: HrRepository, cache: CacheBuster, tenancy: TenancyApi): Employees {
  const run = runner(tenantTx);
  const scope = (ctx: ErpContext, permission: string) => ({ ctx, permission });

  const visible = async (tx: TxHandle, ctx: ErpContext, permission: string, id: string) => {
    const [e] = await repo.employees(tx, scope(ctx, permission), id);
    if (!e) throw notFound('employee');
    return e;
  };
  const stillWritable = async (tx: TxHandle, ctx: ErpContext, id: string) => {
    const [e] = await repo.employees(tx, scope(ctx, 'hr.employee.write'), id);
    if (!e) throw outOfScope('hr.employee.write');
    return e;
  };
  const writeScope = (ctx: ErpContext) => ctx.tenant?.scopes['hr.employee.write'];
  /**
   * The department and manager an employee write points at must be in the caller's write scope
   * (tenant scope: anyone in the tenant); otherwise the same 400 as a nonexistent id, so nothing leaks.
   */
  const assertReferences = async (tx: TxHandle, ctx: ErpContext, e: { departmentId?: string; managerId?: string | null; userId?: string | null }) => {
    const w = scope(ctx, 'hr.employee.write');
    if (e.departmentId && !(await repo.departments(tx, w, e.departmentId)).length) throw new HrInvalid('department not found');
    if (e.managerId && !(await repo.employees(tx, w, e.managerId)).length) throw new HrInvalid('manager not found');
    // No FK can reach platform.tenant_user from here (module boundary): a link must name one of this tenant's logins.
    if (e.userId && !(await tenancy.hasLogin(tx, e.userId))) throw new HrInvalid('login not found');
  };
  /** PeopleDirectory feeds the gateway's cached permissions: bust whoever's link changed, after commit. */
  const bust = (ctx: ErpContext, ...users: (string | null)[]) =>
    cache.bustPermissions(ctx, [...new Set(users.filter((u): u is string => !!u))]);

  return {
    list: (ctx) => run(ctx, (tx) => repo.employees(tx, scope(ctx, 'hr.employee.read'))),

    get: (ctx, id) => run(ctx, (tx) => visible(tx, ctx, 'hr.employee.read', id)),

    async create(ctx, e) {
      if (writeScope(ctx) === 'self') throw outOfScope('hr.employee.write'); // a new employee is never the caller
      const made = await run(ctx, async (tx) => {
        await assertReferences(tx, ctx, e);
        return stillWritable(tx, ctx, await repo.insertEmployee(tx, e));
      });
      await bust(ctx, made.userId);
      return made;
    },

    async update(ctx, id, changes) {
      const { before, after } = await run(ctx, async (tx) => {
        const before = await visible(tx, ctx, 'hr.employee.write', id);
        // Under self scope these would widen the caller's own scope (PeopleDirectory reads them).
        const locked = SELF_LOCKED.filter((k) => changes[k] !== undefined);
        if (writeScope(ctx) === 'self' && locked.length) {
          throw apiError(403, 'PERMISSION_DENIED', `self scope on hr.employee.write cannot change ${locked.join(', ')}`);
        }
        assertEmployment({ ...before, ...changes });
        await assertReferences(tx, ctx, changes);
        if (changes.managerId) {
          assertAcyclic(id, changes.managerId, await repo.lockReportingLines(tx), 'the employee');
        }
        await repo.updateEmployee(tx, id, changes);
        return { before, after: await stillWritable(tx, ctx, id) };
      });
      if (before.userId !== after.userId || before.departmentId !== after.departmentId || before.status !== after.status) {
        await bust(ctx, before.userId, after.userId);
      }
      return after;
    },

    contracts: (ctx, id) => run(ctx, async (tx) => {
      await visible(tx, ctx, 'hr.employee.read', id);
      return repo.contracts(tx, id);
    }),

    addContract: (ctx, id, c) => run(ctx, async (tx) => {
      assertEmployed(await visible(tx, ctx, 'hr.employee.write', id));
      assertContractDates(c);
      return repo.insertContract(tx, { employeeId: id, ...c });
    }),

    logins(ctx) {
      if (writeScope(ctx) === 'self') throw outOfScope('hr.employee.write'); // self scope may not relink anyone
      return run(ctx, (tx) => tenancy.logins(tx));
    },

    me: (ctx) => run(ctx, async (tx) => {
      const e = UUID.test(ctx.subject.userId) ? await repo.employeeByUser(tx, ctx.subject.userId) : undefined;
      if (!e) throw notFound('employee record for this login');
      return e;
    }),
  };
}

/** HR's side of the PeopleDirectory port that access reads on its own tenant transaction. */
export const peopleDirectory = (repo: HrRepository): PeopleDirectory => ({
  whoIs: (userId, tx) => repo.whoIs(tx, userId),
  requester: (id, tx) => repo.requester(tx, id),
  usersOf: (ids, tx) => repo.usersOf(tx, ids),
  departmentsOf: (ids, tx) => repo.departmentsOf(tx, ids),
  directory: (tx) => repo.directory(tx),
});
