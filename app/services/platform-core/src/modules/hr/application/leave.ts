import type { ErpContext, TxHandle } from '@erp/contracts';
import { apiError } from '../../../shared/errors';
import type { TenantTx } from '../../../shared/tenant-tx';
import { assertEmployed, HrConflict, HrInvalid } from '../domain/hr';
import {
  assertTransition, assertWithinBalance, balance, cancellable, decidable, type LeaveRequest, type LeaveStatus, type LeaveType,
  leavePeriod,
} from '../domain/leave';
import { notFound, outOfScope, runner, UUID } from './hr';
import type { HrRepository } from './hr.repository';
import type { LeaveRepository, LeaveRow, LeaveTypeFields } from './leave.repository';

// HR slice 2 (feature hr.leave). Access to a request is that over its employee: the hr.leave.* scope
// (self / department subtree / tenant), plus one relationship: an active employee reads and decides the
// requests of their direct reports without any permission. Nobody decides their own request.
// Not readable → 404; readable but not allowed → 403.

export type LeaveView = LeaveRequest & { canDecide: boolean; canCancel: boolean };
export interface LeaveBalance { leaveTypeId: string; leaveTypeName: string; year: number; allowance: number; taken: number; pending: number; remaining: number }

export interface Leave {
  types(ctx: ErpContext): Promise<LeaveType[]>;
  createType(ctx: ErpContext, t: LeaveTypeFields): Promise<LeaveType>;
  updateType(ctx: ErpContext, id: string, t: Partial<LeaveTypeFields>): Promise<LeaveType>;
  requests(ctx: ErpContext): Promise<LeaveView[]>;
  request(ctx: ErpContext, r: { employeeId?: string; leaveTypeId: string; startDate: string; endDate: string; reason: string | null }): Promise<LeaveView>;
  decide(ctx: ErpContext, id: string, to: 'approved' | 'rejected', note: string | null): Promise<LeaveView>;
  cancel(ctx: ErpContext, id: string): Promise<LeaveView>;
  balances(ctx: ErpContext, q: { employeeId?: string; year?: number }): Promise<LeaveBalance[]>;
}
export const LEAVE = Symbol('LEAVE');

/** The server's date, ISO. shortcut: UTC, not the tenant's time zone; matters only around midnight. */
const today = () => new Date().toISOString().slice(0, 10);
const denied = (message: string) => apiError(403, 'PERMISSION_DENIED', message);

export function leave(tenantTx: TenantTx, hr: HrRepository, repo: LeaveRepository): Leave {
  const run = runner(tenantTx);
  /** The caller's own active employee record, fresh from this transaction (not the cached context). */
  const me = async (tx: TxHandle, ctx: ErpContext) =>
    (UUID.test(ctx.subject.userId) && (await hr.whoIs(tx, ctx.subject.userId))?.employeeId) || null;
  const mayDecide = (r: LeaveRow, self: string | null) => r.employeeId !== self && (r.manages || r.approve);

  const view = (r: LeaveRow, self: string | null): LeaveView => {
    const { read: _r, write, approve: _a, manages: _m, ...rest } = r;
    return { ...rest, canDecide: decidable(r.status) && mayDecide(r, self), canCancel: write && cancellable(r.status, r.startDate, today()) };
  };
  const readable = async (tx: TxHandle, ctx: ErpContext, self: string | null, id: string) => {
    const [r] = await repo.requests(tx, ctx, self, id);
    if (!r) throw notFound('leave request');
    return r;
  };
  const transition = async (tx: TxHandle, ctx: ErpContext, self: string | null, r: LeaveRow, to: LeaveStatus, decision?: { by: string; note: string | null }) => {
    assertTransition(r, to, today());
    if (!(await repo.setStatus(tx, r.id, r.status, to, decision))) throw new HrConflict('the request changed meanwhile; reload it');
    return view(await readable(tx, ctx, self, r.id), self);
  };
  const assertTypeAdmin = (ctx: ErpContext) => {
    if (!ctx.tenant?.permissions.includes('hr.leave.approve') || ctx.tenant.scopes['hr.leave.approve'] !== 'tenant') {
      throw denied('leave types need tenant scope on hr.leave.approve');
    }
  };
  /** The employee a request or balance is about: the caller's own record when not given. */
  const subject = async (tx: TxHandle, ctx: ErpContext, self: string | null, employeeId?: string) => {
    const id = employeeId ?? self;
    if (!id) throw notFound('employee record for this login');
    const e = await repo.employee(tx, ctx, self, id);
    if (!e || !(e.read || e.write)) throw notFound('employee');
    return { id, ...e };
  };

  return {
    types: (ctx) => run(ctx, (tx) => repo.types(tx)),

    async createType(ctx, t) {
      assertTypeAdmin(ctx);
      return run(ctx, (tx) => repo.insertType(tx, t));
    },

    async updateType(ctx, id, t) {
      assertTypeAdmin(ctx);
      return run(ctx, async (tx) => {
        const r = await repo.updateType(tx, id, t);
        if (!r) throw notFound('leave type');
        return r;
      });
    },

    requests: (ctx) => run(ctx, async (tx) => {
      const self = await me(tx, ctx);
      return (await repo.requests(tx, ctx, self)).map((r) => view(r, self));
    }),

    request: (ctx, r) => run(ctx, async (tx) => {
      const days = leavePeriod(r.startDate, r.endDate, r.startDate <= r.endDate ? await repo.holidays(tx, r.startDate, r.endDate) : []);
      const self = await me(tx, ctx);
      const e = await subject(tx, ctx, self, r.employeeId);
      if (!e.write) throw denied('the employee is outside your hr.leave.write scope');
      // One request at a time per employee: the overlap and balance checks below hold until commit.
      assertEmployed({ status: (await repo.lockEmployee(tx, e.id))! });
      const [type] = await repo.types(tx, r.leaveTypeId);
      if (!type) throw new HrInvalid('leave type not found');
      if (await repo.overlaps(tx, e.id, r.startDate, r.endDate)) throw new HrConflict('the period overlaps another pending or approved request');
      if (type.annualDays !== null) {
        const u = (await repo.usage(tx, e.id, Number(r.startDate.slice(0, 4)))).get(type.id) ?? { taken: 0, pending: 0 };
        assertWithinBalance(days, balance(type.annualDays, u.taken, u.pending));
      }
      const id = await repo.insertRequest(tx, { employeeId: e.id, leaveTypeId: type.id, startDate: r.startDate, endDate: r.endDate, days, reason: r.reason });
      const [made] = await repo.requests(tx, ctx, self, id);
      if (!made) throw outOfScope('hr.leave.read');
      return view(made, self);
    }),

    decide: (ctx, id, to, note) => run(ctx, async (tx) => {
      const self = await me(tx, ctx);
      const r = await readable(tx, ctx, self, id);
      // Own record whatever its status: `self` is null for someone who left, which would let them approve their own request.
      const own = UUID.test(ctx.subject.userId) ? (await hr.employeeByUser(tx, ctx.subject.userId))?.id : undefined;
      if (r.employeeId === self || r.employeeId === own) throw denied('you cannot decide your own leave request');
      if (!mayDecide(r, self) || !UUID.test(ctx.subject.userId)) throw denied('only the employee\'s manager or hr.leave.approve over them decides');
      return transition(tx, ctx, self, r, to, { by: ctx.subject.userId, note });
    }),

    cancel: (ctx, id) => run(ctx, async (tx) => {
      const self = await me(tx, ctx);
      const r = await readable(tx, ctx, self, id);
      if (!r.write) throw denied('the employee is outside your hr.leave.write scope');
      return transition(tx, ctx, self, r, 'cancelled');
    }),

    balances: (ctx, q) => run(ctx, async (tx) => {
      const self = await me(tx, ctx);
      const e = await subject(tx, ctx, self, q.employeeId);
      if (!e.read) throw notFound('employee');
      const year = q.year ?? Number(today().slice(0, 4));
      const usage = await repo.usage(tx, e.id, year);
      return (await repo.types(tx)).flatMap((t) => {
        if (t.annualDays === null) return [];
        const u = usage.get(t.id) ?? { taken: 0, pending: 0 };
        return [{ leaveTypeId: t.id, leaveTypeName: t.name, year, ...balance(t.annualDays, u.taken, u.pending) }];
      });
    }),
  };
}
