import type { ErpContext, TxHandle } from '@erp/contracts';
import { scopeFilter } from '@erp/nest-platform';
import { and, desc, eq, gte, inArray, lte, ne, or, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { dbOf } from '../../../shared/infrastructure/db';
import type { MissionFields, MissionRepository, MissionStatus } from '../application/mission.repository';
import { HrInvalid } from '../domain/hr';
import { employeeTarget } from './hr.repository.drizzle';
import { employee, missionOrder } from './schema';

// Same footing as leave.repository.drizzle: the caller's tenant transaction, RLS for the tenant, scopeFilter over the mission's employee.

const currentTenant = sql`current_setting('app.tenant_id')::uuid`;
const bool = (s: SQL | undefined) => sql<boolean>`(${s})`;
const name = sql<string>`${employee.firstName} || ' ' || ${employee.lastName}`;
// numeric columns travel as strings in pg; the application speaks numbers.
const money = (n: number | null) => (n === null ? null : n.toFixed(2));
const stored = <T extends MissionFields>(m: T) =>
  ({ ...m, costTransport: money(m.costTransport), costAccommodation: money(m.costAccommodation), costMeals: money(m.costMeals), costOther: money(m.costOther) });
const amount = (c: AnyPgColumn) => sql<number | null>`${c}`.mapWith(Number);
const access = (ctx: ErpContext, me: string | null) => ({
  read: bool(or(scopeFilter(ctx, 'hr.mission.read', employeeTarget), me ? eq(employee.managerId, me) : sql`false`)),
  write: bool(scopeFilter(ctx, 'hr.mission.write', employeeTarget)),
});
const mapped = <T>(q: Promise<T>): Promise<T> => q.catch((e: { code?: string }) => {
  if (e.code === '23503') throw new HrInvalid('employee not found');
  throw e;
});

export class DrizzleMissionRepository implements MissionRepository {
  async employee(tx: TxHandle, ctx: ErpContext, me: string | null, id: string) {
    const [e] = await dbOf(tx).select({ status: employee.status, ...access(ctx, me) }).from(employee).where(eq(employee.id, id));
    return e;
  }

  async lockEmployee(tx: TxHandle, id: string) {
    const [e] = await dbOf(tx).select({ status: employee.status }).from(employee).where(eq(employee.id, id)).for('no key update');
    return e?.status;
  }

  async missions(tx: TxHandle, ctx: ErpContext, me: string | null, id?: string, alsoIds: string[] = []) {
    const a = access(ctx, me);
    return dbOf(tx).select({
      id: missionOrder.id, employeeId: missionOrder.employeeId, employeeName: name,
      destination: missionOrder.destination, purpose: missionOrder.purpose, startDate: missionOrder.startDate, endDate: missionOrder.endDate,
      transportMode: missionOrder.transportMode, currency: missionOrder.currency, costTransport: amount(missionOrder.costTransport),
      costAccommodation: amount(missionOrder.costAccommodation), costMeals: amount(missionOrder.costMeals), costOther: amount(missionOrder.costOther),
      status: missionOrder.status, decidedBy: missionOrder.decidedBy, decidedAt: missionOrder.decidedAt,
      decisionNote: missionOrder.decisionNote, createdAt: missionOrder.createdAt, ...a,
    }).from(missionOrder)
      .innerJoin(employee, eq(employee.id, missionOrder.employeeId))
      .where(and(id ? eq(missionOrder.id, id) : undefined, alsoIds.length ? or(a.read, inArray(missionOrder.id, alsoIds)) : a.read))
      .orderBy(desc(missionOrder.startDate), desc(missionOrder.createdAt));
  }

  async overlaps(tx: TxHandle, employeeId: string, start: string, end: string, exceptId?: string) {
    const rows = await dbOf(tx).select({ id: missionOrder.id }).from(missionOrder).where(and(
      eq(missionOrder.employeeId, employeeId), inArray(missionOrder.status, ['pending', 'approved']),
      lte(missionOrder.startDate, end), gte(missionOrder.endDate, start), exceptId ? ne(missionOrder.id, exceptId) : undefined,
    )).limit(1);
    return rows.length > 0;
  }

  async insert(tx: TxHandle, m: Parameters<MissionRepository['insert']>[1]) {
    const [row] = await mapped(dbOf(tx).insert(missionOrder).values({ tenantId: currentTenant, ...stored(m) }).returning({ id: missionOrder.id }));
    return row.id;
  }

  async update(tx: TxHandle, id: string, m: Parameters<MissionRepository['update']>[2]) {
    const rows = await dbOf(tx).update(missionOrder).set(stored(m))
      .where(and(eq(missionOrder.id, id), eq(missionOrder.status, 'pending'))).returning({ id: missionOrder.id });
    return rows.length > 0;
  }

  async summaries(tx: TxHandle, ids: string[]) {
    if (!ids.length) return [];
    return dbOf(tx).select({ id: missionOrder.id, employeeName: name, destination: missionOrder.destination, startDate: missionOrder.startDate, endDate: missionOrder.endDate })
      .from(missionOrder).innerJoin(employee, eq(employee.id, missionOrder.employeeId)).where(inArray(missionOrder.id, ids));
  }

  async setStatus(tx: TxHandle, id: string, from: MissionStatus, to: MissionStatus, decision?: { by: string; note: string | null }) {
    const set = decision ? { status: to, decidedBy: decision.by, decidedAt: new Date(), decisionNote: decision.note } : { status: to };
    const rows = await dbOf(tx).update(missionOrder).set(set)
      .where(and(eq(missionOrder.id, id), eq(missionOrder.status, from))).returning({ id: missionOrder.id });
    return rows.length > 0;
  }
}
