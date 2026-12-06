import type { ErpContext, TxHandle } from '@erp/contracts';
import { apiError } from '../../../shared/errors';
import type { TenantTx } from '../../../shared/tenant-tx';
import {
  assertLocation, assertShift, type AttendanceEntry, type AttendanceSettings, effectiveZone, localDate, type Location, type Punch,
  workedMinutes,
} from '../domain/attendance';
import { assertEmployed, HrConflict } from '../domain/hr';
import type { AttendanceRepository, AttendanceRow } from './attendance.repository';
import { notFound, runner, UUID } from './hr';
import type { HrRepository } from './hr.repository';

// HR slice 3, step 1 (feature hr.attendance): presence. An employee punches only for themselves, at the
// server's time. Corrections (add, edit, delete) are for the employee's direct manager or hr.attendance.manage
// over them, never for one's own entries. Reading: hr.attendance.read / .manage scope, or the direct-report
// relationship. Where a punch came from (IP, location) is shown only to the employee and to who may correct it.
// Not readable → 404; readable but not allowed → 403.

export type AttendanceView = Omit<AttendanceEntry, 'punchIn' | 'punchOut'> & {
  punchIn: Punch | null; punchOut: Punch | null; minutes: number | null; canEdit: boolean;
};
export interface Attendance {
  settings(ctx: ErpContext): Promise<AttendanceSettings>;
  saveSettings(ctx: ErpContext, s: AttendanceSettings): Promise<AttendanceSettings>;
  /** Entries the caller may read whose work date lies in [from, to]; one employee's when given. */
  entries(ctx: ErpContext, q: { employeeId?: string; from: string; to: string }): Promise<AttendanceView[]>;
  clockIn(ctx: ErpContext, location: Location | null): Promise<AttendanceView>;
  clockOut(ctx: ErpContext, location: Location | null): Promise<AttendanceView>;
  add(ctx: ErpContext, e: { employeeId: string; clockIn: Date; clockOut: Date; note: string | null }): Promise<AttendanceView>;
  correct(ctx: ErpContext, id: string, c: { clockIn?: Date; clockOut?: Date; note?: string | null }): Promise<AttendanceView>;
  remove(ctx: ErpContext, id: string): Promise<void>;
}
export const ATTENDANCE = Symbol('ATTENDANCE');

const denied = (message: string) => apiError(403, 'PERMISSION_DENIED', message);

export function attendance(tenantTx: TenantTx, hr: HrRepository, repo: AttendanceRepository): Attendance {
  const run = runner(tenantTx);
  /** The caller's active employee id, and their own record whatever its status (someone who left is still "own"). */
  const who = async (tx: TxHandle, ctx: ErpContext) => {
    if (!UUID.test(ctx.subject.userId)) return { self: null, own: null };
    const self = (await hr.whoIs(tx, ctx.subject.userId))?.employeeId ?? null;
    return { self, own: self ?? (await hr.employeeByUser(tx, ctx.subject.userId))?.id ?? null };
  };
  type Who = Awaited<ReturnType<typeof who>>;
  const isOwn = (employeeId: string, w: Who) => employeeId === w.self || employeeId === w.own;

  const view = (r: AttendanceRow, w: Who): AttendanceView => {
    const { read: _r, manage, manages, ...rest } = r;
    const canEdit = !isOwn(r.employeeId, w) && (manage || manages);
    const shown = canEdit || isOwn(r.employeeId, w);
    return { ...rest, punchIn: shown ? r.punchIn : null, punchOut: shown ? r.punchOut : null, minutes: workedMinutes(r), canEdit };
  };
  const read = async (tx: TxHandle, ctx: ErpContext, w: Who, id: string) => {
    const [r] = await repo.entries(tx, ctx, w.self, { id });
    if (!r) throw notFound('attendance entry');
    return r;
  };
  /** The employee a correction is about, refused unless the caller may correct them. */
  const correctable = async (tx: TxHandle, ctx: ErpContext, w: Who, employeeId: string) => {
    const e = await repo.employee(tx, ctx, w.self, employeeId);
    if (!e?.read) throw notFound('employee');
    if (isOwn(employeeId, w)) throw denied('you cannot correct your own attendance');
    if (!(e.manage || e.manages) || !UUID.test(ctx.subject.userId)) throw denied('only the employee\'s manager or hr.attendance.manage over them corrects attendance');
    await repo.lockEmployee(tx, employeeId);
    return e;
  };
  const assertFree = async (tx: TxHandle, employeeId: string, clockIn: Date, clockOut: Date | null, exceptId?: string) => {
    if (await repo.overlaps(tx, employeeId, clockIn, clockOut, exceptId)) throw new HrConflict('the period overlaps another entry of this employee');
  };
  /** The caller as an active employee, locked for this transaction. */
  const meLocked = async (tx: TxHandle, ctx: ErpContext) => {
    const w = await who(tx, ctx);
    if (!w.self) throw notFound('active employee record for this login');
    assertEmployed({ status: (await repo.lockEmployee(tx, w.self))! });
    return { w, self: w.self };
  };

  return {
    settings: (ctx) => run(ctx, (tx) => repo.settings(tx)),

    async saveSettings(ctx, s) {
      if (ctx.tenant?.scopes['hr.attendance.manage'] !== 'tenant') throw denied('attendance settings need tenant scope on hr.attendance.manage');
      return run(ctx, (tx) => repo.saveSettings(tx, s));
    },

    entries: (ctx, q) => run(ctx, async (tx) => {
      const w = await who(tx, ctx);
      return (await repo.entries(tx, ctx, w.self, q)).map((r) => view(r, w));
    }),

    clockIn: (ctx, location) => run(ctx, async (tx) => {
      const { w, self } = await meLocked(tx, ctx);
      const s = await repo.settings(tx);
      assertLocation(location, s);
      const open = await repo.openEntry(tx, self);
      if (open) throw new HrConflict(`you are already clocked in since ${open.clockIn.toISOString()}`);
      const now = new Date();
      await assertFree(tx, self, now, null);
      const timezone = effectiveZone((await repo.employee(tx, ctx, self, self))!.timezone, s);
      const id = await repo.insert(tx, {
        employeeId: self, clockIn: now, clockOut: null, timezone, workDate: localDate(now, timezone), source: 'clock', note: null,
        punchIn: { ip: ctx.clientIp ?? null, location }, createdBy: ctx.subject.userId,
      });
      return view(await read(tx, ctx, w, id), w);
    }),

    clockOut: (ctx, location) => run(ctx, async (tx) => {
      const { w, self } = await meLocked(tx, ctx);
      assertLocation(location, await repo.settings(tx));
      const open = await repo.openEntry(tx, self);
      if (!open) throw new HrConflict('you are not clocked in');
      const now = new Date();
      assertShift(open.clockIn, now, now);
      if (!(await repo.clockOut(tx, open.id, now, { ip: ctx.clientIp ?? null, location }))) throw new HrConflict('the entry changed meanwhile; reload it');
      return view(await read(tx, ctx, w, open.id), w);
    }),

    add: (ctx, e) => run(ctx, async (tx) => {
      const w = await who(tx, ctx);
      const emp = await correctable(tx, ctx, w, e.employeeId);
      assertShift(e.clockIn, e.clockOut, new Date());
      await assertFree(tx, e.employeeId, e.clockIn, e.clockOut);
      const timezone = effectiveZone(emp.timezone, await repo.settings(tx));
      const id = await repo.insert(tx, {
        employeeId: e.employeeId, clockIn: e.clockIn, clockOut: e.clockOut, timezone, workDate: localDate(e.clockIn, timezone),
        source: 'manual', note: e.note, punchIn: { ip: null, location: null }, createdBy: ctx.subject.userId,
      });
      return view(await read(tx, ctx, w, id), w);
    }),

    correct: (ctx, id, c) => run(ctx, async (tx) => {
      const w = await who(tx, ctx);
      const r = await read(tx, ctx, w, id);
      await correctable(tx, ctx, w, r.employeeId);
      const clockIn = c.clockIn ?? r.clockIn;
      const clockOut = c.clockOut ?? r.clockOut;
      assertShift(clockIn, clockOut, new Date());
      await assertFree(tx, r.employeeId, clockIn, clockOut, id);
      // The entry keeps the zone it was punched in: a correction never re-reads today's zone.
      await repo.correct(tx, id, { clockIn, clockOut, workDate: localDate(clockIn, r.timezone), note: c.note === undefined ? r.note : c.note, by: ctx.subject.userId });
      return view(await read(tx, ctx, w, id), w);
    }),

    remove: (ctx, id) => run(ctx, async (tx) => {
      const w = await who(tx, ctx);
      const r = await read(tx, ctx, w, id);
      await correctable(tx, ctx, w, r.employeeId);
      await repo.remove(tx, id);
    }),
  };
}
