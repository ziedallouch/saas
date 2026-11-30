import type { TxHandle } from './tx';

/**
 * Who a user is in the org structure, for the `self` and `department` scopes. Provided by HR;
 * access injects it optionally, so a platform-core without HR leaves both fields absent (fail closed).
 * Runs on the caller's open tenant transaction: never checks out a second connection.
 */
export interface PeopleDirectory {
  /** null: no active employee is linked to this login in the transaction's tenant. */
  whoIs(userId: string, tx: TxHandle): Promise<{ employeeId: string; departmentId: string } | null>;
}
export const PEOPLE_DIRECTORY = Symbol('PEOPLE_DIRECTORY');
