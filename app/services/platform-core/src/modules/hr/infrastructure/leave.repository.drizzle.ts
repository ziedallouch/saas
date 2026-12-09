import type { ErpContext, TxHandle } from '@erp/contracts';
import { scopeFilter } from '@erp/nest-platform';
import { and, asc, between, desc, eq, gte, inArray, lte, ne, or, type SQL, sql, sum } from 'drizzle-orm';
import { dbOf } from '../../../shared/infrastructure/db';
import type { LeaveRepository } from '../application/leave.repository';
import { HrConflict, HrInvalid } from '../domain/hr';
import { employeeTarget } from './hr.repository.drizzle';
import { employee, holiday, leaveRequest, leaveType } from './schema';

// Same footing as hr.repository.drizzle: the caller's tenant transaction, RLS for the tenant, and
// scopeFilter over the request's employee for the rows within it. pg returns numeric as strings: Number() here.

const currentTenant = sql`current_setting('app.tenant_id')::uuid`;
const REFERENCE: Record<string, string> = {
  leave_type_tenant_id_name_key: 'a leave type with this name already exists',
  leave_request_tenant_id_employee_id_fkey: 'employee not found',
  leave_request_tenant_id_leave_type_id_fkey: 'leave type not found',
};
const mapped = <T>(q: Promise<T>): Promise<T> => q.catch((e: { code?: string; constraint?: string }) => {
  const message = REFERENCE[e.constraint ?? ''];
  if (e.code === '23505') throw new HrConflict(message ?? 'already exists');
  if (e.code === '23503') throw new HrInvalid(message ?? 'a referenced record was not found');
  throw e;
});

const typeCols = { id: leaveType.id, name: leaveType.name, paid: leaveType.paid, annualDays: leaveType.annualDays, createdAt: leaveType.createdAt };
const toType = <T extends { annualDays: string | null }>(t: T) => ({ ...t, annualDays: t.annualDays === null ? null : Number(t.annualDays) });
const bool = (s: SQL | undefined) => sql<boolean>`(${s})`;

/** The caller's access over `employee` rows, as select columns (see LeaveAccess). */
const access = (ctx: ErpContext, me: string | null) => {
  const manages = me ? eq(employee.managerId, me) : sql`false`;
  return {
    read: bool(or(scopeFilter(ctx, 'hr.leave.read', employeeTarget), manages)),
    write: bool(scopeFilter(ctx, 'hr.leave.write', employeeTarget)),
    approve: bool(scopeFilter(ctx, 'hr.leave.approve', employeeTarget)),
    manages: bool(manages),
  };
};
const LIVE = ['pending', 'approved'] as const;

export class DrizzleLeaveRepository implements LeaveRepository {
  async types(tx: TxHandle, id?: string) {
    const rows = await dbOf(tx).select(typeCols).from(leaveType).where(id ? eq(leaveType.id, id) : undefined).orderBy(asc(leaveType.name));
    return rows.map(toType);
  }

  async insertType(tx: TxHandle, t: Parameters<LeaveRepository['insertType']>[1]) {
    const [r] = await mapped(dbOf(tx).insert(leaveType)
      .values({ tenantId: currentTenant, ...t, annualDays: t.annualDays?.toString() ?? null }).returning(typeCols));
    return toType(r);
  }

  async updateType(tx: TxHandle, id: string, t: Parameters<LeaveRepository['updateType']>[2]) {
    const set = { ...t, annualDays: t.annualDays === undefined ? undefined : t.annualDays?.toString() ?? null };
    const [r] = await mapped(dbOf(tx).update(leaveType).set(set).where(eq(leaveType.id, id)).returning(typeCols));
    return r && toType(r);
  }

  async employee(tx: TxHandle, ctx: ErpContext, me: string | null, id: string) {
    const [e] = await dbOf(tx).select({ status: employee.status, ...access(ctx, me) }).from(employee).where(eq(employee.id, id));
    return e;
  }

  async lockEmployee(tx: TxHandle, id: string) {
    const [e] = await dbOf(tx).select({ status: employee.status }).from(employee).where(eq(employee.id, id)).for('no key update');
    return e?.status;
  }

  async requests(tx: TxHandle, ctx: ErpContext, me: string | null, id?: string, alsoIds: string[] = []) {
    const a = access(ctx, me);
    const rows = await dbOf(tx).select({
      id: leaveRequest.id, employeeId: leaveRequest.employeeId,
      employeeName: sql<string>`${employee.firstName} || ' ' || ${employee.lastName}`,
      leaveTypeId: leaveRequest.leaveTypeId, leaveTypeName: leaveType.name,
      startDate: leaveRequest.startDate, endDate: leaveRequest.endDate, days: leaveRequest.days, reason: leaveRequest.reason,
      status: leaveRequest.status, decidedBy: leaveRequest.decidedBy, decidedAt: leaveRequest.decidedAt,
      decisionNote: leaveRequest.decisionNote, createdAt: leaveRequest.createdAt, ...a,
    }).from(leaveRequest)
      .innerJoin(employee, eq(employee.id, leaveRequest.employeeId))
      .innerJoin(leaveType, eq(leaveType.id, leaveRequest.leaveTypeId))
      .where(and(id ? eq(leaveRequest.id, id) : undefined, alsoIds.length ? or(a.read, inArray(leaveRequest.id, alsoIds)) : a.read))
      .orderBy(desc(leaveRequest.startDate), desc(leaveRequest.createdAt));
    return rows.map((r) => ({ ...r, days: Number(r.days) }));
  }

  async overlaps(tx: TxHandle, employeeId: string, start: string, end: string, exceptId?: string) {
    const rows = await dbOf(tx).select({ id: leaveRequest.id }).from(leaveRequest).where(and(
      eq(leaveRequest.employeeId, employeeId), inArray(leaveRequest.status, [...LIVE]),
      lte(leaveRequest.startDate, end), gte(leaveRequest.endDate, start), exceptId ? ne(leaveRequest.id, exceptId) : undefined,
    )).limit(1);
    return rows.length > 0;
  }

  async holidays(tx: TxHandle, start: string, end: string) {
    return (await dbOf(tx).select({ day: holiday.day }).from(holiday).where(between(holiday.day, start, end))).map((h) => h.day);
  }

  async approved(tx: TxHandle, employeeIds: string[], from: string, to: string) {
    if (!employeeIds.length) return [];
    return dbOf(tx).select({ employeeId: leaveRequest.employeeId, startDate: leaveRequest.startDate, endDate: leaveRequest.endDate }).from(leaveRequest).where(and(
      inArray(leaveRequest.employeeId, employeeIds), eq(leaveRequest.status, 'approved'), lte(leaveRequest.startDate, to), gte(leaveRequest.endDate, from),
    ));
  }

  async usage(tx: TxHandle, employeeId: string, year: number) {
    const rows = await dbOf(tx).select({ leaveTypeId: leaveRequest.leaveTypeId, status: leaveRequest.status, days: sum(leaveRequest.days) })
      .from(leaveRequest)
      .where(and(eq(leaveRequest.employeeId, employeeId), inArray(leaveRequest.status, [...LIVE]),
        between(leaveRequest.startDate, `${year}-01-01`, `${year}-12-31`)))
      .groupBy(leaveRequest.leaveTypeId, leaveRequest.status);
    const out = new Map<string, { taken: number; pending: number }>();
    for (const r of rows) {
      const u = out.get(r.leaveTypeId) ?? { taken: 0, pending: 0 };
      u[r.status === 'approved' ? 'taken' : 'pending'] = Number(r.days);
      out.set(r.leaveTypeId, u);
    }
    return out;
  }

  async insertRequest(tx: TxHandle, r: Parameters<LeaveRepository['insertRequest']>[1]) {
    const [row] = await mapped(dbOf(tx).insert(leaveRequest)
      .values({ tenantId: currentTenant, ...r, days: r.days.toString() }).returning({ id: leaveRequest.id }));
    return row.id;
  }

  async updateRequest(tx: TxHandle, id: string, r: Parameters<LeaveRepository['updateRequest']>[2]) {
    const rows = await mapped(dbOf(tx).update(leaveRequest).set({ ...r, days: r.days.toString() })
      .where(and(eq(leaveRequest.id, id), eq(leaveRequest.status, 'pending'))).returning({ id: leaveRequest.id }));
    return rows.length > 0;
  }

  async summaries(tx: TxHandle, ids: string[]) {
    if (!ids.length) return [];
    return dbOf(tx).select({
      id: leaveRequest.id, employeeName: sql<string>`${employee.firstName} || ' ' || ${employee.lastName}`, leaveTypeName: leaveType.name,
      startDate: leaveRequest.startDate, endDate: leaveRequest.endDate,
    }).from(leaveRequest)
      .innerJoin(employee, eq(employee.id, leaveRequest.employeeId))
      .innerJoin(leaveType, eq(leaveType.id, leaveRequest.leaveTypeId))
      .where(inArray(leaveRequest.id, ids));
  }

  async setStatus(tx: TxHandle, id: string, from: Parameters<LeaveRepository['setStatus']>[2], to: Parameters<LeaveRepository['setStatus']>[3],
    decision?: { by: string; note: string | null }) {
    const set = decision ? { status: to, decidedBy: decision.by, decidedAt: new Date(), decisionNote: decision.note } : { status: to };
    const rows = await dbOf(tx).update(leaveRequest).set(set)
      .where(and(eq(leaveRequest.id, id), eq(leaveRequest.status, from))).returning({ id: leaveRequest.id });
    return rows.length > 0;
  }
}
