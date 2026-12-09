import type { TxHandle } from '@erp/contracts';
import { sql } from 'drizzle-orm';
import { dbOf } from '../../../shared/infrastructure/db';

export type ChainLink = { departmentId: string; managerEmployeeId: string | null; managerUserId: string | null };

/** The department and each ancestor to the root, nearest first, with its manager's login (null when the manager left). */
export async function departmentChain(tx: TxHandle, departmentId: string | null): Promise<ChainLink[]> {
  // Department ids are acyclic (assertAcyclic on every write), so the recursion ends at the root.
  const { rows } = await dbOf(tx).execute(sql`
    WITH RECURSIVE chain AS (
      SELECT id, parent_id, 0 AS depth FROM hr.department WHERE id = ${departmentId}
      UNION ALL SELECT p.id, p.parent_id, c.depth + 1 FROM hr.department p JOIN chain c ON p.id = c.parent_id WHERE c.depth < 64)
    SELECT c.id AS "departmentId", dm.employee_id AS "managerEmployeeId",
           CASE WHEN m.status = 'active' THEN m.user_id END AS "managerUserId"
    FROM chain c LEFT JOIN hr.department_manager dm ON dm.department_id = c.id
                 LEFT JOIN hr.employee m ON m.id = dm.employee_id
    ORDER BY c.depth`);
  return rows as ChainLink[];
}
