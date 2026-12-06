import type { ErpContext, TxHandle } from '@erp/contracts';
import { scopeFilter } from '@erp/nest-platform';
import { and, asc, between, eq, inArray, or, type SQL, sql } from 'drizzle-orm';
import { dbOf } from '../../../shared/infrastructure/db';
import type { PlanningRepository } from '../application/planning.repository';
import { HrConflict, HrInvalid } from '../domain/hr';
import { employeeTarget } from './hr.repository.drizzle';
import { department, departmentManager, employee, holiday, patternAssignment as assignment, planningLog, planningOverride as override, planningWeek, workPattern as pattern } from './schema';

// Same footing as the other hr repositories: the caller's tenant transaction, RLS for the tenant, scopeFilter
// over the employee for the rows within it. `head`: the employee's department is one `me` manages, or below one.

const currentTenant = sql`current_setting('app.tenant_id')::uuid`;
const REFERENCE: Record<string, string> = {
  work_pattern_tenant_id_name_key: 'a work pattern with this name already exists',
  holiday_tenant_id_day_key: 'this date is already a holiday',
  pattern_assignment_tenant_id_pattern_id_fkey: 'work pattern not found',
};
const mapped = <T>(q: Promise<T>): Promise<T> => q.catch((e: { code?: string; constraint?: string }) => {
  const message = REFERENCE[e.constraint ?? ''];
  if (e.code === '23505') throw new HrConflict(message ?? 'already exists');
  if (e.code === '23503') throw new HrInvalid(message ?? 'a referenced record was not found');
  throw e;
});
const bool = (s: SQL | undefined) => sql<boolean>`(${s})`;
const holidayCols = { id: holiday.id, day: holiday.day, name: holiday.name };
const patternCols = { id: pattern.id, name: pattern.name, week: pattern.week, createdAt: pattern.createdAt };

/**
 * The departments `me` heads: those they manage and every one below.
 * shortcut: loads the whole department tree; fine for hundreds of departments, move to a recursive query in scope.ts beyond.
 */
async function headed(tx: TxHandle, me: string | null): Promise<string[]> {
  if (!me) return [];
  const roots = await dbOf(tx).select({ id: departmentManager.departmentId }).from(departmentManager).where(eq(departmentManager.employeeId, me));
  if (!roots.length) return [];
  const tree = await dbOf(tx).select({ id: department.id, parent: department.parentId }).from(department);
  const out = new Set(roots.map((r) => r.id));
  for (let grew = true; grew;) {
    grew = false;
    for (const d of tree) if (d.parent && out.has(d.parent) && !out.has(d.id)) { out.add(d.id); grew = true; }
  }
  return [...out];
}

/** The caller's access over `employee` rows, as select columns (see PlanningAccess); `heads` from headed(). */
const access = (ctx: ErpContext, heads: string[]) => {
  const head = heads.length ? inArray(employee.departmentId, heads) : sql`false`;
  return {
    read: bool(or(scopeFilter(ctx, 'hr.planning.read', employeeTarget), head)),
    write: bool(scopeFilter(ctx, 'hr.planning.write', employeeTarget)),
    approve: bool(scopeFilter(ctx, 'hr.planning.approve', employeeTarget)),
    head: bool(head),
  };
};

export class DrizzlePlanningRepository implements PlanningRepository {
  patterns(tx: TxHandle, id?: string) {
    return dbOf(tx).select(patternCols).from(pattern).where(id ? eq(pattern.id, id) : undefined).orderBy(asc(pattern.name));
  }

  async insertPattern(tx: TxHandle, p: { name: string; week: Parameters<PlanningRepository['insertPattern']>[1]['week'] }) {
    const [r] = await mapped(dbOf(tx).insert(pattern).values({ tenantId: currentTenant, ...p }).returning(patternCols));
    return r;
  }

  async updatePattern(tx: TxHandle, id: string, p: Parameters<PlanningRepository['updatePattern']>[2]) {
    const set = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));
    if (!Object.keys(set).length) return (await this.patterns(tx, id))[0];
    const [r] = await mapped(dbOf(tx).update(pattern).set(set).where(eq(pattern.id, id)).returning(patternCols));
    return r;
  }

  async deletePattern(tx: TxHandle, id: string) {
    const rows = await dbOf(tx).delete(pattern).where(eq(pattern.id, id)).returning({ id: pattern.id }).catch((e: { code?: string }) => {
      if (e.code === '23503') throw new HrConflict('the pattern is assigned to employees; assign them another one first');
      throw e;
    });
    return rows.length > 0;
  }

  async people(tx: TxHandle, ctx: ErpContext, me: string | null, q: { departmentId?: string; employeeId?: string }) {
    const a = access(ctx, await headed(tx, me));
    return dbOf(tx).select({
      id: employee.id, name: sql<string>`${employee.firstName} || ' ' || ${employee.lastName}`, departmentId: employee.departmentId,
      status: employee.status, timezone: employee.timezone, ...a,
    }).from(employee).where(and(
      q.departmentId ? eq(employee.departmentId, q.departmentId) : undefined, q.employeeId ? eq(employee.id, q.employeeId) : undefined, a.read,
    )).orderBy(asc(employee.lastName), asc(employee.firstName));
  }

  private assignmentQuery(tx: TxHandle) {
    return dbOf(tx).select({
      id: assignment.id, employeeId: assignment.employeeId, patternId: assignment.patternId, patternName: pattern.name,
      startDate: assignment.startDate, createdAt: assignment.createdAt,
    }).from(assignment).leftJoin(pattern, eq(pattern.id, assignment.patternId));
  }

  assignments(tx: TxHandle, employeeIds: string[]) {
    return this.assignmentQuery(tx).where(inArray(assignment.employeeId, employeeIds)).orderBy(asc(assignment.startDate));
  }

  async assignment(tx: TxHandle, id: string) {
    return (await this.assignmentQuery(tx).where(eq(assignment.id, id)))[0];
  }

  async assign(tx: TxHandle, a: { employeeId: string; patternId: string | null; startDate: string; by: string }) {
    const [r] = await mapped(dbOf(tx).insert(assignment)
      .values({ tenantId: currentTenant, employeeId: a.employeeId, patternId: a.patternId, startDate: a.startDate, createdBy: a.by })
      .onConflictDoUpdate({ target: [assignment.tenantId, assignment.employeeId, assignment.startDate], set: { patternId: a.patternId, createdBy: a.by, createdAt: new Date() } })
      .returning({ id: assignment.id }));
    return r.id;
  }

  async unassign(tx: TxHandle, id: string) {
    await dbOf(tx).delete(assignment).where(eq(assignment.id, id));
  }

  overrides(tx: TxHandle, employeeIds: string[], from: string, to: string) {
    return dbOf(tx).select({
      employeeId: override.employeeId, day: override.day, ranges: override.ranges, note: override.note, updatedBy: override.updatedBy, updatedAt: override.updatedAt,
    }).from(override).where(and(inArray(override.employeeId, employeeIds), between(override.day, from, to)));
  }

  async setOverride(tx: TxHandle, o: Parameters<PlanningRepository['setOverride']>[1]) {
    const set = { ranges: o.ranges, note: o.note, updatedBy: o.by, updatedAt: new Date() };
    await dbOf(tx).insert(override).values({ tenantId: currentTenant, employeeId: o.employeeId, day: o.day, ...set })
      .onConflictDoUpdate({ target: [override.tenantId, override.employeeId, override.day], set });
  }

  async clearOverride(tx: TxHandle, employeeId: string, day: string) {
    await dbOf(tx).delete(override).where(and(eq(override.employeeId, employeeId), eq(override.day, day)));
  }

  weeks(tx: TxHandle, employeeIds: string[], fromWeek: string, toWeek: string) {
    return dbOf(tx).select({
      employeeId: planningWeek.employeeId, weekStart: planningWeek.weekStart, days: planningWeek.days, timezone: planningWeek.timezone,
      confirmedBy: planningWeek.confirmedBy, confirmedAt: planningWeek.confirmedAt,
    }).from(planningWeek).where(and(inArray(planningWeek.employeeId, employeeIds), between(planningWeek.weekStart, fromWeek, toWeek)));
  }

  async confirmWeek(tx: TxHandle, w: Parameters<PlanningRepository['confirmWeek']>[1]) {
    await dbOf(tx).insert(planningWeek).values({
      tenantId: currentTenant, employeeId: w.employeeId, weekStart: w.weekStart, days: w.days, timezone: w.timezone, confirmedBy: w.by,
    });
  }

  async setConfirmedDay(tx: TxHandle, employeeId: string, weekStart: string, index: number, ranges: Parameters<PlanningRepository['setConfirmedDay']>[4]) {
    await dbOf(tx).update(planningWeek).set({ days: sql`jsonb_set(${planningWeek.days}, ${`{${index}}`}::text[], ${JSON.stringify(ranges)}::jsonb)` })
      .where(and(eq(planningWeek.employeeId, employeeId), eq(planningWeek.weekStart, weekStart)));
  }

  async reopenWeek(tx: TxHandle, employeeId: string, weekStart: string) {
    const rows = await dbOf(tx).delete(planningWeek).where(and(eq(planningWeek.employeeId, employeeId), eq(planningWeek.weekStart, weekStart)))
      .returning({ id: planningWeek.id });
    return rows.length > 0;
  }

  holidays(tx: TxHandle, from: string, to: string) {
    return dbOf(tx).select(holidayCols).from(holiday).where(between(holiday.day, from, to)).orderBy(asc(holiday.day));
  }

  async insertHoliday(tx: TxHandle, h: { day: string; name: string }) {
    const [r] = await mapped(dbOf(tx).insert(holiday).values({ tenantId: currentTenant, ...h }).returning(holidayCols));
    return r;
  }

  async deleteHoliday(tx: TxHandle, id: string) {
    return (await dbOf(tx).delete(holiday).where(eq(holiday.id, id)).returning({ id: holiday.id })).length > 0;
  }

  async log(tx: TxHandle, e: Parameters<PlanningRepository['log']>[1]) {
    await dbOf(tx).insert(planningLog).values({ tenantId: currentTenant, employeeId: e.employeeId, weekStart: e.weekStart, action: e.action, day: e.day ?? null, byUser: e.by });
  }
}
