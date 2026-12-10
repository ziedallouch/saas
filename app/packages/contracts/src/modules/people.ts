import type { TxHandle } from './tx';

/**
 * Who a user is in the org structure, for the `self` and `department` scopes. Provided by HR;
 * access injects it optionally, so a platform-core without HR leaves both fields absent (fail closed).
 * Runs on the caller's open tenant transaction: never checks out a second connection.
 */
export interface PeopleDirectory {
  /** null: no active employee is linked to this login in the transaction's tenant. */
  whoIs(userId: string, tx: TxHandle): Promise<{ employeeId: string; departmentId: string } | null>;
  /** The requester, their manager and the managers up the department tree; null: unknown employee. Manager logins are null when the manager left, has none, or the login is disabled. */
  requester(employeeId: string, tx: TxHandle): Promise<{
    employeeId: string; userId: string | null; status: 'active' | 'left'; managerUserId: string | null;
    chain: { departmentId: string; managerEmployeeId: string | null; managerUserId: string | null }[];
  } | null>;
  /** Every requested id is a key; null when the employee has no login, left, is unknown, or the login is disabled. */
  usersOf(employeeIds: string[], tx: TxHandle): Promise<Record<string, string | null>>;
  /** Every requested login is a key; null when no active employee is linked to it. */
  departmentsOf(userIds: string[], tx: TxHandle): Promise<Record<string, string | null>>;
  directory(tx: TxHandle): Promise<{ employees: { id: string; name: string }[]; departments: { id: string; name: string; parentId: string | null }[] }>;
}
export const PEOPLE_DIRECTORY = Symbol('PEOPLE_DIRECTORY');
