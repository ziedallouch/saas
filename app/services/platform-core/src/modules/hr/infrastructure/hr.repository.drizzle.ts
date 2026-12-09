import type { TxHandle } from '@erp/contracts';
import { scopeFilter, type ScopeTarget } from '@erp/nest-platform';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { dbOf } from '../../../shared/infrastructure/db';
import type { HrRepository } from '../application/hr.repository';
import { HrConflict, HrInvalid } from '../domain/hr';
import { contract, department, departmentManager, employee } from './schema';

// Every call runs on the caller's tenant transaction (TenantTx), so RLS decides which tenant;
// scopeFilter narrows to the rows the permission's scope reaches. New rows take tenant_id from the SET LOCAL.

const currentTenant = sql`current_setting('app.tenant_id')::uuid`;
const tree = { table: department, id: department.id, parent: department.parentId };
export const employeeTarget: ScopeTarget = { employee: employee.id, department: employee.departmentId, departments: tree };
// A department has no owner, so `self` scope on hr.department.* matches nothing (fail closed).
const departmentTarget: ScopeTarget = { employee: department.id, department: department.id, departments: tree };

const REFERENCE: Record<string, string> = {
  department_tenant_id_parent_id_name_key: 'a department with this name already exists under this parent',
  employee_tenant_id_user_id_key: 'this login is already linked to another employee',
  department_tenant_id_parent_id_fkey: 'parent department not found',
  employee_tenant_id_department_id_fkey: 'department not found',
  employee_tenant_id_manager_id_fkey: 'manager not found',
  department_manager_tenant_id_employee_id_fkey: 'department manager not found',
};

/** Unique and FK violations as domain errors; the composite FKs also make another tenant's id "not found". */
const mapped = <T>(q: Promise<T>): Promise<T> => q.catch((e: { code?: string; constraint?: string }) => {
  const message = REFERENCE[e.constraint ?? ''];
  if (e.code === '23505') throw new HrConflict(message ?? 'already exists');
  if (e.code === '23503') throw new HrInvalid(message ?? 'a referenced record was not found');
  throw e;
});

const departmentCols = { id: department.id, name: department.name, parentId: department.parentId, managerId: sql<string | null>`${departmentManager.employeeId}`, createdAt: department.createdAt };
const employeeCols = {
  id: employee.id, userId: employee.userId, firstName: employee.firstName, lastName: employee.lastName, email: employee.email,
  jobTitle: employee.jobTitle, departmentId: employee.departmentId, managerId: employee.managerId, hireDate: employee.hireDate,
  status: employee.status, leftOn: employee.leftOn, timezone: employee.timezone, createdAt: employee.createdAt,
};
const contractCols = {
  id: contract.id, employeeId: contract.employeeId, type: contract.type, startDate: contract.startDate, endDate: contract.endDate, createdAt: contract.createdAt,
};
const isEmpty = (o: object) => Object.values(o).every((v) => v === undefined);

export class DrizzleHrRepository implements HrRepository {
  departments: HrRepository['departments'] = (tx, { ctx, permission }, id) =>
    dbOf(tx).select(departmentCols).from(department)
      .leftJoin(departmentManager, eq(departmentManager.departmentId, department.id))
      .where(and(id ? eq(department.id, id) : undefined, scopeFilter(ctx, permission, departmentTarget)))
      .orderBy(asc(department.name), asc(department.id));

  async insertDepartment(tx: TxHandle, d: { name: string; parentId: string | null }) {
    const [r] = await mapped(dbOf(tx).insert(department).values({ tenantId: currentTenant, ...d }).returning({ id: department.id }));
    return r.id;
  }

  async updateDepartment(tx: TxHandle, id: string, d: { name?: string; parentId?: string | null }) {
    if (!isEmpty(d)) await mapped(dbOf(tx).update(department).set(d).where(eq(department.id, id)));
  }

  async setDepartmentManager(tx: TxHandle, departmentId: string, employeeId: string | null) {
    await dbOf(tx).delete(departmentManager).where(eq(departmentManager.departmentId, departmentId));
    if (employeeId) await mapped(dbOf(tx).insert(departmentManager).values({ tenantId: currentTenant, departmentId, employeeId }));
  }

  async deleteDepartment(tx: TxHandle, id: string) {
    await dbOf(tx).delete(department).where(eq(department.id, id)).catch((e: { code?: string }) => {
      if (e.code === '23503') throw new HrConflict('the department still has employees or child departments');
      throw e;
    });
  }

  async lockDepartmentTree(tx: TxHandle) {
    const rows = await dbOf(tx).select({ id: department.id, parent: department.parentId }).from(department).for('no key update');
    return new Map(rows.map((r) => [r.id, r.parent]));
  }

  employees: HrRepository['employees'] = (tx, { ctx, permission }, id) =>
    dbOf(tx).select(employeeCols).from(employee)
      .where(and(id ? eq(employee.id, id) : undefined, scopeFilter(ctx, permission, employeeTarget)))
      .orderBy(asc(employee.lastName), asc(employee.firstName), asc(employee.id));

  async employeeByUser(tx: TxHandle, userId: string) {
    const [e] = await dbOf(tx).select(employeeCols).from(employee).where(eq(employee.userId, userId));
    return e;
  }

  async whoIs(tx: TxHandle, userId: string) {
    const [e] = await dbOf(tx).select({ employeeId: employee.id, departmentId: employee.departmentId }).from(employee)
      .where(and(eq(employee.userId, userId), eq(employee.status, 'active')));
    return e ?? null;
  }

  async requester(tx: TxHandle, id: string) {
    const db = dbOf(tx);
    const [e] = await db.select({ employeeId: employee.id, userId: employee.userId, status: employee.status, departmentId: employee.departmentId, managerId: employee.managerId })
      .from(employee).where(eq(employee.id, id));
    if (!e) return null;
    const [mgr] = e.managerId ? await db.select({ userId: employee.userId }).from(employee).where(and(eq(employee.id, e.managerId), eq(employee.status, 'active'))) : [];
    // Department ids are acyclic (assertAcyclic on every write), so the recursion ends at the root.
    const { rows } = await db.execute(sql`
      WITH RECURSIVE chain AS (
        SELECT id, parent_id, 0 AS depth FROM hr.department WHERE id = ${e.departmentId}
        UNION ALL SELECT p.id, p.parent_id, c.depth + 1 FROM hr.department p JOIN chain c ON p.id = c.parent_id WHERE c.depth < 64)
      SELECT c.id AS "departmentId", dm.employee_id AS "managerEmployeeId",
             CASE WHEN m.status = 'active' THEN m.user_id END AS "managerUserId"
      FROM chain c LEFT JOIN hr.department_manager dm ON dm.department_id = c.id
                   LEFT JOIN hr.employee m ON m.id = dm.employee_id
      ORDER BY c.depth`);
    return { employeeId: e.employeeId, userId: e.userId, status: e.status, managerUserId: mgr?.userId ?? null,
      chain: rows as { departmentId: string; managerEmployeeId: string | null; managerUserId: string | null }[] };
  }

  async usersOf(tx: TxHandle, ids: string[]) {
    const out: Record<string, string | null> = Object.fromEntries(ids.map((i) => [i, null]));
    if (!ids.length) return out;
    for (const r of await dbOf(tx).select({ id: employee.id, userId: employee.userId }).from(employee)
      .where(and(inArray(employee.id, ids), eq(employee.status, 'active')))) out[r.id] = r.userId;
    return out;
  }

  async departmentsOf(tx: TxHandle, userIds: string[]) {
    const out: Record<string, string | null> = Object.fromEntries(userIds.map((i) => [i, null]));
    if (!userIds.length) return out;
    for (const r of await dbOf(tx).select({ userId: employee.userId, departmentId: employee.departmentId }).from(employee)
      .where(and(inArray(employee.userId, userIds), eq(employee.status, 'active')))) out[r.userId!] = r.departmentId;
    return out;
  }

  async directory(tx: TxHandle) {
    const db = dbOf(tx);
    const people = await db.select({ id: employee.id, first: employee.firstName, last: employee.lastName }).from(employee).orderBy(asc(employee.lastName), asc(employee.firstName), asc(employee.id));
    return {
      employees: people.map((p) => ({ id: p.id, name: `${p.first} ${p.last}` })),
      departments: await db.select({ id: department.id, name: department.name, parentId: department.parentId }).from(department).orderBy(asc(department.name), asc(department.id)),
    };
  }

  async insertEmployee(tx: TxHandle, e: Parameters<HrRepository['insertEmployee']>[1]) {
    const [r] = await mapped(dbOf(tx).insert(employee).values({ tenantId: currentTenant, ...e }).returning({ id: employee.id }));
    return r.id;
  }

  async updateEmployee(tx: TxHandle, id: string, e: Parameters<HrRepository['updateEmployee']>[2]) {
    if (!isEmpty(e)) await mapped(dbOf(tx).update(employee).set(e).where(eq(employee.id, id)));
  }

  // shortcut: loads and locks the whole reporting map; move to a recursive CTE walk if a tenant reaches tens of thousands of employees.
  async lockReportingLines(tx: TxHandle) {
    const rows = await dbOf(tx).select({ id: employee.id, manager: employee.managerId }).from(employee).for('no key update');
    return new Map(rows.map((r) => [r.id, r.manager]));
  }

  contracts(tx: TxHandle, employeeId: string) {
    return dbOf(tx).select(contractCols).from(contract).where(eq(contract.employeeId, employeeId))
      .orderBy(asc(contract.startDate), asc(contract.id));
  }

  async insertContract(tx: TxHandle, c: Parameters<HrRepository['insertContract']>[1]) {
    const [r] = await mapped(dbOf(tx).insert(contract).values({ tenantId: currentTenant, ...c }).returning(contractCols));
    return r;
  }
}
