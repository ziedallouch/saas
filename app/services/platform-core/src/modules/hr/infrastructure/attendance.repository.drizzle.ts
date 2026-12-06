import type { ErpContext, TxHandle } from '@erp/contracts';
import { scopeFilter } from '@erp/nest-platform';
import { and, between, desc, eq, gt, inArray, isNull, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import { dbOf } from '../../../shared/infrastructure/db';
import type { AttendanceRepository, EntryFields } from '../application/attendance.repository';
import { DEFAULT_SETTINGS, type Location } from '../domain/attendance';
import { HrConflict, HrInvalid } from '../domain/hr';
import { employeeTarget } from './hr.repository.drizzle';
import { attendanceEntry as entry, employee, settings } from './schema';

// Same footing as leave.repository.drizzle: the caller's tenant transaction, RLS for the tenant, scopeFilter
// over the entry's employee for the rows within it. pg returns numeric as strings: Number() here.

const currentTenant = sql`current_setting('app.tenant_id')::uuid`;
const mapped = <T>(q: Promise<T>): Promise<T> => q.catch((e: { code?: string; constraint?: string }) => {
  if (e.code === '23505' && e.constraint === 'attendance_entry_open') throw new HrConflict('the employee is already clocked in');
  if (e.code === '23503') throw new HrInvalid('employee not found');
  throw e;
});
const bool = (s: SQL | undefined) => sql<boolean>`(${s})`;
const num = (v: string | null) => (v === null ? null : Number(v));
const loc = (lat: string | null, lng: string | null, acc: string | null): Location | null =>
  lat === null || lng === null ? null : { latitude: Number(lat), longitude: Number(lng), accuracy: num(acc) };
const locCols = (l: Location | null) => ({ latitude: l?.latitude.toString() ?? null, longitude: l?.longitude.toString() ?? null, accuracy: l?.accuracy?.toString() ?? null });

/** The caller's access over `employee` rows, as select columns (see AttendanceAccess). */
const access = (ctx: ErpContext, me: string | null) => {
  const manages = me ? eq(employee.managerId, me) : sql`false`;
  const manage = scopeFilter(ctx, 'hr.attendance.manage', employeeTarget);
  return { read: bool(or(scopeFilter(ctx, 'hr.attendance.read', employeeTarget), manage, manages)), manage: bool(manage), manages: bool(manages) };
};

export class DrizzleAttendanceRepository implements AttendanceRepository {
  async settings(tx: TxHandle) {
    const [s] = await dbOf(tx).select({ timezone: settings.timezone, requireLocation: settings.requireLocation, lateGraceMinutes: settings.lateGraceMinutes }).from(settings);
    return s ?? DEFAULT_SETTINGS;
  }

  async saveSettings(tx: TxHandle, s: Parameters<AttendanceRepository['saveSettings']>[1]) {
    const [r] = await dbOf(tx).insert(settings).values({ tenantId: currentTenant, ...s })
      .onConflictDoUpdate({ target: settings.tenantId, set: { ...s, updatedAt: new Date() } })
      .returning({ timezone: settings.timezone, requireLocation: settings.requireLocation, lateGraceMinutes: settings.lateGraceMinutes });
    return r;
  }

  async employee(tx: TxHandle, ctx: ErpContext, me: string | null, id: string) {
    const [e] = await dbOf(tx).select({ status: employee.status, timezone: employee.timezone, ...access(ctx, me) }).from(employee).where(eq(employee.id, id));
    return e;
  }

  async lockEmployee(tx: TxHandle, id: string) {
    const [e] = await dbOf(tx).select({ status: employee.status }).from(employee).where(eq(employee.id, id)).for('no key update');
    return e?.status;
  }

  async entries(tx: TxHandle, ctx: ErpContext, me: string | null, q: Parameters<AttendanceRepository['entries']>[3]) {
    const a = access(ctx, me);
    const rows = await dbOf(tx).select({
      e: entry, employeeName: sql<string>`${employee.firstName} || ' ' || ${employee.lastName}`, ...a,
    }).from(entry)
      .innerJoin(employee, eq(employee.id, entry.employeeId))
      .where(and(
        q.id ? eq(entry.id, q.id) : undefined,
        q.employeeId ? eq(entry.employeeId, q.employeeId) : undefined,
        q.from && q.to ? between(entry.workDate, q.from, q.to) : undefined,
        a.read,
      ))
      .orderBy(desc(entry.clockIn));
    return rows.map(({ e, employeeName, read, manage, manages }) => ({
      id: e.id, employeeId: e.employeeId, employeeName, clockIn: e.clockIn, clockOut: e.clockOut, timezone: e.timezone, workDate: e.workDate,
      source: e.source, note: e.note,
      punchIn: { ip: e.inIp, location: loc(e.inLatitude, e.inLongitude, e.inAccuracy) },
      punchOut: e.clockOut ? { ip: e.outIp, location: loc(e.outLatitude, e.outLongitude, e.outAccuracy) } : null,
      createdBy: e.createdBy, createdAt: e.createdAt, updatedBy: e.updatedBy, updatedAt: e.updatedAt, read, manage, manages,
    }));
  }

  async readable(tx: TxHandle, ctx: ErpContext, me: string | null, employeeIds: string[]) {
    if (!employeeIds.length) return new Set<string>();
    const rows = await dbOf(tx).select({ id: employee.id }).from(employee).where(and(inArray(employee.id, employeeIds), access(ctx, me).read));
    return new Set(rows.map((r) => r.id));
  }

  async shifts(tx: TxHandle, employeeIds: string[], from: string, to: string) {
    if (!employeeIds.length) return [];
    return dbOf(tx).select({ employeeId: entry.employeeId, clockIn: entry.clockIn, clockOut: entry.clockOut, timezone: entry.timezone, workDate: entry.workDate })
      .from(entry).where(and(inArray(entry.employeeId, employeeIds), between(entry.workDate, from, to)));
  }

  async openEntry(tx: TxHandle, employeeId: string) {
    const [r] = await dbOf(tx).select({ id: entry.id, clockIn: entry.clockIn }).from(entry)
      .where(and(eq(entry.employeeId, employeeId), isNull(entry.clockOut)));
    return r;
  }

  async overlaps(tx: TxHandle, employeeId: string, clockIn: Date, clockOut: Date | null, exceptId?: string) {
    const rows = await dbOf(tx).select({ id: entry.id }).from(entry).where(and(
      eq(entry.employeeId, employeeId), exceptId ? ne(entry.id, exceptId) : undefined,
      or(isNull(entry.clockOut), gt(entry.clockOut, clockIn)),
      clockOut ? lt(entry.clockIn, clockOut) : undefined,
    )).limit(1);
    return rows.length > 0;
  }

  async insert(tx: TxHandle, e: EntryFields) {
    const l = locCols(e.punchIn.location);
    const [r] = await mapped(dbOf(tx).insert(entry).values({
      tenantId: currentTenant, employeeId: e.employeeId, clockIn: e.clockIn, clockOut: e.clockOut, timezone: e.timezone, workDate: e.workDate,
      source: e.source, note: e.note, inIp: e.punchIn.ip, inLatitude: l.latitude, inLongitude: l.longitude, inAccuracy: l.accuracy, createdBy: e.createdBy,
    }).returning({ id: entry.id }));
    return r.id;
  }

  async clockOut(tx: TxHandle, id: string, at: Date, punch: Parameters<AttendanceRepository['clockOut']>[3]) {
    const l = locCols(punch.location);
    const rows = await dbOf(tx).update(entry)
      .set({ clockOut: at, outIp: punch.ip, outLatitude: l.latitude, outLongitude: l.longitude, outAccuracy: l.accuracy })
      .where(and(eq(entry.id, id), isNull(entry.clockOut))).returning({ id: entry.id });
    return rows.length > 0;
  }

  async correct(tx: TxHandle, id: string, c: Parameters<AttendanceRepository['correct']>[2]) {
    await dbOf(tx).update(entry).set({
      clockIn: c.clockIn, clockOut: c.clockOut, workDate: c.workDate, note: c.note, source: 'manual', updatedBy: c.by, updatedAt: new Date(),
    }).where(eq(entry.id, id));
  }

  async remove(tx: TxHandle, id: string) {
    await dbOf(tx).delete(entry).where(eq(entry.id, id));
  }
}
