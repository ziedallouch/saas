import type { ErpContext } from '@erp/contracts';
import { apiError } from '../../../shared/errors';
import type { TenantTx } from '../../../shared/tenant-tx';
import { effectiveZone, localDate } from '../domain/attendance';
import { type ReportDay, reportDay, type ReportTotals, reportTotals, type ReportWeek, reportWeeks } from '../domain/report';
import type { AttendanceRepository } from './attendance.repository';
import { callerIds, runner } from './hr';
import type { HrRepository } from './hr.repository';
import type { LeaveRepository } from './leave.repository';
import { plannedDays } from './planning';
import type { PlanningRepository } from './planning.repository';

// HR slice 3, step 3: presence against planning, computed on read (features hr.attendance and hr.planning).
// A row per employee whose planning and attendance the caller reads, or whom the caller heads as department
// manager: the planning they confirm is what the comparison is about. Holidays and approved leave plan nothing.

export interface ReportRow { employeeId: string; name: string; departmentId: string; days: ReportDay[]; weeks: ReportWeek[]; totals: ReportTotals }
export interface Report {
  /** One department's active members, or one employee; at most 62 days. */
  report(ctx: ErpContext, q: { from: string; to: string; departmentId?: string; employeeId?: string }): Promise<ReportRow[]>;
}
export const REPORT = Symbol('REPORT');

export function report(tenantTx: TenantTx, hr: HrRepository, attendance: AttendanceRepository, planning: PlanningRepository, leave: LeaveRepository): Report {
  const run = runner(tenantTx);
  return {
    report: (ctx, q) => {
      if (!ctx.tenant?.features.includes('hr.planning')) throw apiError(403, 'FEATURE_NOT_ENTITLED', 'hr.planning is not in this tenant\'s pack');
      return run(ctx, async (tx) => {
        const w = await callerIds(hr, tx, ctx);
        const people = (await planning.people(tx, ctx, w.self, q)).filter((p) => p.status === 'active' || q.employeeId);
        const presence = await attendance.readable(tx, ctx, w.self, people.map((p) => p.id));
        const shown = people.filter((p) => p.head || presence.has(p.id));
        const ids = shown.map((p) => p.id);
        const [planned, shifts, leaves, holidays, settings] = await Promise.all([
          plannedDays(planning, tx, ids, q.from, q.to), attendance.shifts(tx, ids, q.from, q.to), leave.approved(tx, ids, q.from, q.to),
          planning.holidays(tx, q.from, q.to), attendance.settings(tx),
        ]);
        const holiday = new Map(holidays.map((h) => [h.day, h.name]));
        const now = new Date();
        return shown.map((p) => {
          const today = localDate(now, effectiveZone(p.timezone, settings));
          const mine = shifts.filter((s) => s.employeeId === p.id);
          const away = leaves.filter((l) => l.employeeId === p.id);
          const days = planned.get(p.id)!.map((d) => reportDay({
            date: d.date, ranges: d.ranges, shifts: mine.filter((s) => s.workDate === d.date), holiday: holiday.get(d.date) ?? null,
            leave: away.some((l) => l.startDate <= d.date && d.date <= l.endDate), grace: settings.lateGraceMinutes, today,
          }));
          const weeks = reportWeeks(days);
          return { employeeId: p.id, name: p.name, departmentId: p.departmentId, days, weeks, totals: reportTotals(days, weeks) };
        });
      });
    },
  };
}
