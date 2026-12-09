import type { ErpContext, PeopleDirectory, TxHandle } from '@erp/contracts';
import type { Contract, ContractType, Department, Employee } from '../domain/hr';

export type NewEmployee = Omit<Employee, 'id' | 'status' | 'leftOn' | 'timezone' | 'createdAt'> & { timezone?: string | null };
export type EmployeeChanges = Partial<Omit<Employee, 'id' | 'createdAt'>>;

/**
 * The hr tables, always on an open tenant transaction: RLS decides which tenant, and `scope`
 * (ctx + permission → scopeFilter) which rows within it. Writes throw HrInvalid on a missing
 * reference (department, manager, parent) and HrConflict on a duplicate.
 */
export interface HrRepository {
  /** Departments the permission's scope reaches, ordered by name; `id` narrows to one. */
  departments(tx: TxHandle, scope: { ctx: ErpContext; permission: string }, id?: string): Promise<Department[]>;
  insertDepartment(tx: TxHandle, d: { name: string; parentId: string | null }): Promise<string>;
  updateDepartment(tx: TxHandle, id: string, d: { name?: string; parentId?: string | null }): Promise<void>;
  /** Sets or clears the department's manager; HrInvalid when the employee is not in the tenant. */
  setDepartmentManager(tx: TxHandle, departmentId: string, employeeId: string | null): Promise<void>;
  /** HrConflict while it has employees or child departments. */
  deleteDepartment(tx: TxHandle, id: string): Promise<void>;
  /** Locks (FOR NO KEY UPDATE) every department of the tenant for this transaction: id → parent. */
  lockDepartmentTree(tx: TxHandle): Promise<Map<string, string | null>>;

  /** Employees the permission's scope reaches, ordered by last then first name; `id` narrows to one. */
  employees(tx: TxHandle, scope: { ctx: ErpContext; permission: string }, id?: string): Promise<Employee[]>;
  employeeByUser(tx: TxHandle, userId: string): Promise<Employee | undefined>;
  /** The active employee linked to a login, for PeopleDirectory. */
  whoIs(tx: TxHandle, userId: string): Promise<{ employeeId: string; departmentId: string } | null>;
  /** Facts for PeopleDirectory; see its docs. */
  requester(tx: TxHandle, employeeId: string): Promise<Awaited<ReturnType<PeopleDirectory['requester']>>>;
  usersOf(tx: TxHandle, employeeIds: string[]): Promise<Record<string, string | null>>;
  departmentsOf(tx: TxHandle, userIds: string[]): Promise<Record<string, string | null>>;
  directory(tx: TxHandle): Promise<Awaited<ReturnType<PeopleDirectory['directory']>>>;
  insertEmployee(tx: TxHandle, e: NewEmployee): Promise<string>;
  updateEmployee(tx: TxHandle, id: string, e: EmployeeChanges): Promise<void>;
  /** Locks (FOR NO KEY UPDATE) every employee of the tenant for this transaction: id → manager. */
  lockReportingLines(tx: TxHandle): Promise<Map<string, string | null>>;

  contracts(tx: TxHandle, employeeId: string): Promise<Contract[]>;
  insertContract(tx: TxHandle, c: { employeeId: string; type: ContractType; startDate: string; endDate: string | null }): Promise<Contract>;
}
export const HR_REPOSITORY = Symbol('HR_REPOSITORY');
