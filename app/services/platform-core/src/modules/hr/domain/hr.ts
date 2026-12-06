// HR slice 1 (feature hr.employee): the org tree, reporting lines, contracts. Pure rules only.
// An employee who left is never deleted: status `left` + left_on keeps every record (no DELETE route).

/** The change would break a structural rule; the application answers 409 CONFLICT. */
export class HrConflict extends Error {}
/** The values are inconsistent; the application answers 400 INVALID_REQUEST. */
export class HrInvalid extends Error {}

/** managerId: the employee who confirms and overrides planning for this department and those below it. */
export interface Department { id: string; name: string; parentId: string | null; managerId: string | null; createdAt: Date }
export type EmployeeStatus = 'active' | 'left';
export interface Employee {
  id: string; userId: string | null; firstName: string; lastName: string; email: string; jobTitle: string | null;
  departmentId: string; managerId: string | null; hireDate: string; status: EmployeeStatus; leftOn: string | null;
  /** IANA zone; null = the tenant default (hr.settings). */
  timezone: string | null; createdAt: Date;
}
export type ContractType = 'permanent' | 'fixed_term' | 'internship' | 'freelance';
export interface Contract { id: string; employeeId: string; type: ContractType; startDate: string; endDate: string | null; createdAt: Date }

/**
 * Refuses making `parent` the parent of `id` when `id` is `parent` or one of its ancestors:
 * a department under its own subtree, or an employee managed through their own chain.
 * `parents` maps every node to its current parent.
 */
export function assertAcyclic(id: string, parent: string | null, parents: Map<string, string | null>, what: string) {
  const seen = new Set<string>();
  for (let p = parent; p && !seen.has(p); p = parents.get(p) ?? null) {
    if (p === id) throw new HrConflict(`${what} would become its own ancestor`);
    seen.add(p);
  }
}

/** Dates are ISO `YYYY-MM-DD`, so string order is date order. */
export function assertContractDates(c: { type: ContractType; startDate: string; endDate: string | null }) {
  if (c.type === 'fixed_term' && !c.endDate) throw new HrInvalid('a fixed_term contract needs an end date');
  if (c.endDate && c.endDate < c.startDate) throw new HrInvalid('end date is before start date');
}

export function assertEmployment(e: { status: EmployeeStatus; leftOn: string | null; hireDate: string }) {
  if (e.status === 'left' && !e.leftOn) throw new HrInvalid('an employee who left needs a leftOn date');
  if (e.status === 'active' && e.leftOn) throw new HrInvalid('an active employee has no leftOn date');
  if (e.leftOn && e.leftOn < e.hireDate) throw new HrInvalid('leftOn is before hireDate');
}

/** A new contract is for someone still employed; past contracts stay readable. */
export function assertEmployed(e: { status: EmployeeStatus }) {
  if (e.status === 'left') throw new HrConflict('the employee has left; their records are kept but closed');
}
