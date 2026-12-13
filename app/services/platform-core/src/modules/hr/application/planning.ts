import type { ErpContext, TxHandle } from '@erp/contracts';
import { apiError } from '../../../shared/errors';
import type { TenantTx } from '../../../shared/tenant-tx';
import { effectiveZone } from '../domain/attendance';
import { HrConflict, HrInvalid } from '../domain/hr';
import {
  addDays, assertRanges, assertWeek, datesBetween, type Holiday, patternOn, planDay, type PlannedDay, type Range, type Week, weekday, weekStart,
  type WorkPattern,
} from '../domain/planning';
import type { AttendanceRepository } from './attendance.repository';
import { type CallerIds, callerIds, notFound, runner, UUID } from './hr';
import type { HrRepository } from './hr.repository';
import type { LeaveRepository } from './leave.repository';
import type { Assignment, PlanningPerson, PlanningRepository } from './planning.repository';

// HR slice 3, step 2 (feature hr.planning). Access to an employee's planning: the hr.planning.* scopes, plus one
// relationship: the manager of a department heads it and every department below (`head`). Nobody plans, overrides,
// confirms or reopens their own planning; a department manager's own is done one level up.
// A confirmed week is a snapshot: pattern and assignment changes never reach it. Inside it, only a head may override
// a day (logged); anyone else reopens the week first. Not readable → 404; readable but not allowed → 403.

export interface PlanRow {
  /** On a holiday (`holiday` holds its name) or approved leave (`leave`), `minutes` is 0, as in the time report; `ranges` stay as planned. */
  employeeId: string; name: string; departmentId: string; days: (PlannedDay & { holiday: string | null; leave: boolean })[];
  /** May assign patterns and override unconfirmed days. */
  canEdit: boolean;
  /** May also override days of a confirmed week. */
  canOverrideConfirmed: boolean;
  canConfirm: boolean;
}
export interface WeekResult { done: string[]; skipped: { name: string; reason: string }[] }
export interface Planning {
  patterns(ctx: ErpContext): Promise<WorkPattern[]>;
  createPattern(ctx: ErpContext, p: { name: string; week: Week }): Promise<WorkPattern>;
  updatePattern(ctx: ErpContext, id: string, p: { name?: string; week?: Week }): Promise<WorkPattern>;
  deletePattern(ctx: ErpContext, id: string): Promise<void>;
  holidays(ctx: ErpContext, year: number): Promise<Holiday[]>;
  createHoliday(ctx: ErpContext, h: { day: string; name: string }): Promise<Holiday>;
  deleteHoliday(ctx: ErpContext, id: string): Promise<void>;
  /** Day-by-day plan of the readable employees of one department, or of one employee; at most 62 days. */
  plan(ctx: ErpContext, q: { from: string; to: string; departmentId?: string; employeeId?: string }): Promise<PlanRow[]>;
  assignments(ctx: ErpContext, employeeId: string): Promise<Assignment[]>;
  /** With endDate, only for that period: assignments inside it are replaced, and the pattern in force after it resumes. */
  assign(ctx: ErpContext, a: { employeeId: string; patternId: string | null; startDate: string; endDate?: string | null }): Promise<Assignment[]>;
  unassign(ctx: ErpContext, id: string): Promise<void>;
  /** ranges null: back to the pattern. */
  setDay(ctx: ErpContext, d: { employeeId: string; date: string; ranges: Range[] | null; note: string | null }): Promise<PlanRow>;
  confirmWeek(ctx: ErpContext, w: { departmentId: string; weekStart: string }): Promise<WeekResult>;
  reopenWeek(ctx: ErpContext, w: { departmentId: string; weekStart: string }): Promise<WeekResult>;
}
export const PLANNING = Symbol('PLANNING');

const denied = (message: string) => apiError(403, 'PERMISSION_DENIED', message);

/** Each employee's planned days in [from, to]: snapshot, then override, then pattern. Holidays are not applied here. */
export async function plannedDays(repo: PlanningRepository, tx: TxHandle, ids: string[], from: string, to: string): Promise<Map<string, PlannedDay[]>> {
  if (!ids.length) return new Map();
  const [assignments, overrides, weeks, patterns] = await Promise.all([
    repo.assignments(tx, ids), repo.overrides(tx, ids, from, to), repo.weeks(tx, ids, weekStart(from), weekStart(to)), repo.patterns(tx),
  ]);
  const week = new Map(patterns.map((p) => [p.id, p.week]));
  const ov = new Map(overrides.map((o) => [`${o.employeeId}|${o.day}`, o]));
  const snap = new Map(weeks.map((s) => [`${s.employeeId}|${s.weekStart}`, s]));
  return new Map(ids.map((id) => {
    const mine = assignments.filter((a) => a.employeeId === id);
    return [id, datesBetween(from, to).map((date) => {
      const pat = patternOn(mine, date)?.patternId;
      return planDay(date, {
        confirmed: snap.get(`${id}|${weekStart(date)}`)?.days[weekday(date)], override: ov.get(`${id}|${date}`), pattern: pat ? week.get(pat) : null,
      });
    })];
  }));
}
const own = (p: PlanningPerson, w: CallerIds) => p.id === w.self || p.id === w.own;
const mayEdit = (p: PlanningPerson, w: CallerIds) => !own(p, w) && (p.write || p.head);
const mayConfirm = (p: PlanningPerson, w: CallerIds) => !own(p, w) && (p.approve || p.head);

export function planning(tenantTx: TenantTx, hr: HrRepository, attendance: AttendanceRepository, repo: PlanningRepository, leave: LeaveRepository): Planning {
  const run = runner(tenantTx);
  const assertPatternAdmin = (ctx: ErpContext, what = 'work patterns') => {
    if (ctx.tenant?.scopes['hr.planning.write'] !== 'tenant') throw denied(`${what} need tenant scope on hr.planning.write`);
  };
  const person = async (tx: TxHandle, ctx: ErpContext, w: CallerIds, employeeId: string) => {
    const [p] = await repo.people(tx, ctx, w.self, { employeeId });
    if (!p) throw notFound('employee');
    return p;
  };
  const editable = async (tx: TxHandle, ctx: ErpContext, w: CallerIds, employeeId: string) => {
    const p = await person(tx, ctx, w, employeeId);
    if (!UUID.test(ctx.subject.userId)) throw denied('planning changes need a user login');
    if (own(p, w)) throw denied('you cannot change your own planning');
    if (!mayEdit(p, w)) throw denied('only hr.planning.write over the employee or their department manager plans them');
    return p;
  };

  const build = async (tx: TxHandle, w: CallerIds, people: PlanningPerson[], from: string, to: string): Promise<PlanRow[]> => {
    const ids = people.map((p) => p.id);
    const [planned, holidays, leaves] = await Promise.all([plannedDays(repo, tx, ids, from, to), repo.holidays(tx, from, to), leave.approved(tx, ids, from, to)]);
    const holiday = new Map(holidays.map((h) => [h.day, h.name]));
    return people.map((p) => ({
      employeeId: p.id, name: p.name, departmentId: p.departmentId,
      days: planned.get(p.id)!.map((d) => {
        const name = holiday.get(d.date) ?? null;
        const away = leaves.some((l) => l.employeeId === p.id && l.startDate <= d.date && d.date <= l.endDate);
        return { ...d, holiday: name, leave: away, minutes: name || away ? 0 : d.minutes };
      }),
      canEdit: mayEdit(p, w), canOverrideConfirmed: !own(p, w) && p.head, canConfirm: mayConfirm(p, w),
    }));
  };

  /** Confirm or reopen one department's week for every member the caller may; the rest are reported, not refused. */
  const eachMember = (action: 'confirm' | 'reopen') => (ctx: ErpContext, q: { departmentId: string; weekStart: string }) => run(ctx, async (tx) => {
    if (weekStart(q.weekStart) !== q.weekStart) throw new HrInvalid('a week starts on a Monday');
    if (!UUID.test(ctx.subject.userId)) throw denied('planning changes need a user login');
    const w = await callerIds(hr, tx, ctx);
    const members = (await repo.people(tx, ctx, w.self, { departmentId: q.departmentId })).filter((p) => p.status === 'active');
    const result: WeekResult = { done: [], skipped: [] };
    const settings = await attendance.settings(tx);
    const end = addDays(q.weekStart, 6);
    for (const p of members) {
      if (own(p, w)) { result.skipped.push({ name: p.name, reason: 'your own planning is confirmed one level up' }); continue; }
      if (!mayConfirm(p, w)) { result.skipped.push({ name: p.name, reason: 'outside your hr.planning.approve scope' }); continue; }
      await attendance.lockEmployee(tx, p.id);
      const confirmed = (await repo.weeks(tx, [p.id], q.weekStart, q.weekStart)).length > 0;
      if (action === 'confirm') {
        if (confirmed) { result.skipped.push({ name: p.name, reason: 'already confirmed' }); continue; }
        const [row] = await build(tx, w, [p], q.weekStart, end);
        await repo.confirmWeek(tx, { employeeId: p.id, weekStart: q.weekStart, days: row.days.map((d) => d.ranges), timezone: effectiveZone(p.timezone, settings), by: ctx.subject.userId });
      } else if (!(await repo.reopenWeek(tx, p.id, q.weekStart))) {
        result.skipped.push({ name: p.name, reason: 'not confirmed' });
        continue;
      }
      await repo.log(tx, { employeeId: p.id, weekStart: q.weekStart, action, by: ctx.subject.userId });
      result.done.push(p.name);
    }
    if (!result.done.length && result.skipped.length && result.skipped.every((s) => s.reason.startsWith('outside') || s.reason.startsWith('your own'))) {
      throw denied(`nobody in this department whose week you may ${action}`);
    }
    return result;
  });

  return {
    patterns: (ctx) => run(ctx, (tx) => repo.patterns(tx)),

    async createPattern(ctx, p) {
      assertPatternAdmin(ctx);
      return run(ctx, (tx) => repo.insertPattern(tx, { ...p, week: assertWeek(p.week) }));
    },

    async updatePattern(ctx, id, p) {
      assertPatternAdmin(ctx);
      return run(ctx, async (tx) => {
        const r = await repo.updatePattern(tx, id, { ...p, week: p.week && assertWeek(p.week) });
        if (!r) throw notFound('work pattern');
        return r;
      });
    },

    async deletePattern(ctx, id) {
      assertPatternAdmin(ctx);
      return run(ctx, async (tx) => {
        if (!(await repo.deletePattern(tx, id))) throw notFound('work pattern');
      });
    },

    holidays: (ctx, year) => run(ctx, (tx) => repo.holidays(tx, `${year}-01-01`, `${year}-12-31`)),

    async createHoliday(ctx, h) {
      assertPatternAdmin(ctx, 'holidays');
      return run(ctx, (tx) => repo.insertHoliday(tx, h));
    },

    async deleteHoliday(ctx, id) {
      assertPatternAdmin(ctx, 'holidays');
      return run(ctx, async (tx) => {
        if (!(await repo.deleteHoliday(tx, id))) throw notFound('holiday');
      });
    },

    plan: (ctx, q) => run(ctx, async (tx) => {
      const w = await callerIds(hr, tx, ctx);
      const people = (await repo.people(tx, ctx, w.self, q)).filter((p) => p.status === 'active' || q.employeeId);
      return build(tx, w, people, q.from, q.to);
    }),

    assignments: (ctx, employeeId) => run(ctx, async (tx) => {
      await person(tx, ctx, await callerIds(hr, tx, ctx), employeeId);
      return repo.assignments(tx, [employeeId]);
    }),

    assign: (ctx, a) => run(ctx, async (tx) => {
      await editable(tx, ctx, await callerIds(hr, tx, ctx), a.employeeId);
      const by = ctx.subject.userId;
      // A period is two assignments: the pattern from the start, and what was in force the day after the end.
      if (a.endDate) {
        if (a.endDate < a.startDate) throw new HrInvalid('the period ends before it starts');
        const after = addDays(a.endDate, 1);
        const before = await repo.assignments(tx, [a.employeeId]);
        const resume = patternOn(before, after)?.patternId ?? null;
        for (const x of before) if (x.startDate > a.startDate && x.startDate <= a.endDate) await repo.unassign(tx, x.id);
        if (!before.some((x) => x.startDate === after)) await repo.assign(tx, { employeeId: a.employeeId, patternId: resume, startDate: after, by });
      }
      await repo.assign(tx, { employeeId: a.employeeId, patternId: a.patternId, startDate: a.startDate, by });
      return repo.assignments(tx, [a.employeeId]);
    }),

    unassign: (ctx, id) => run(ctx, async (tx) => {
      const a = await repo.assignment(tx, id);
      if (!a) throw notFound('assignment');
      await editable(tx, ctx, await callerIds(hr, tx, ctx), a.employeeId);
      await repo.unassign(tx, id);
    }),

    setDay: (ctx, d) => run(ctx, async (tx) => {
      const ranges = d.ranges && assertRanges(d.ranges);
      const w = await callerIds(hr, tx, ctx);
      const p = await editable(tx, ctx, w, d.employeeId);
      await attendance.lockEmployee(tx, p.id);
      const ws = weekStart(d.date);
      const locked = (await repo.weeks(tx, [p.id], ws, ws)).length > 0;
      if (locked && !p.head) throw new HrConflict('this week is confirmed: the department manager changes it, or someone reopens it first');
      if (ranges) await repo.setOverride(tx, { employeeId: p.id, day: d.date, ranges, note: d.note, by: ctx.subject.userId });
      else await repo.clearOverride(tx, p.id, d.date);
      if (locked) {
        // The snapshot follows: the override, or the pattern's day when the override is cleared.
        const pattern = patternOn(await repo.assignments(tx, [p.id]), d.date)?.patternId;
        const week = pattern ? (await repo.patterns(tx, pattern))[0]?.week : undefined;
        await repo.setConfirmedDay(tx, p.id, ws, weekday(d.date), ranges ?? week?.[weekday(d.date)] ?? []);
        await repo.log(tx, { employeeId: p.id, weekStart: ws, action: 'override', day: d.date, by: ctx.subject.userId });
      }
      return (await build(tx, w, [p], ws, addDays(ws, 6)))[0];
    }),

    confirmWeek: eachMember('confirm'),
    reopenWeek: eachMember('reopen'),
  };
}
