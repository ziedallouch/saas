import type { ErpContext, TxHandle, WorkflowApi, WorkflowStatus } from '@erp/contracts';
import { apiError } from '../../../shared/errors';
import type { TenantTx } from '../../../shared/tenant-tx';
import { assertEmployed, HrConflict, HrInvalid } from '../domain/hr';
import {
  assertTransition, assertWithinBalance, balance, cancellable, type LeaveRequest, type LeaveType,
  leavePeriod,
} from '../domain/leave';
import { notFound, outOfScope, runner, UUID } from './hr';
import type { HrRepository } from './hr.repository';
import type { LeaveRepository, LeaveRow, LeaveTypeFields } from './leave.repository';

// HR slice 2 (feature hr.leave). Access to a request is that over its employee: the hr.leave.* scope
// (self / department subtree / tenant), plus two relationships, both without any permission: an active
// employee reads the requests of their direct reports, and the workflow's current approvers and past
// deciders read that request. Requests are decided through the workflow engine (document type hr.leave),
// which calls the subject registered below in its own transaction. Not readable → 404; readable but not allowed → 403.

/** `workflow` is null only for a request filed before the engine that has no workflow row. */
export type LeaveView = LeaveRequest & { canCancel: boolean; workflow: WorkflowStatus | null };
export interface LeaveBalance { leaveTypeId: string; leaveTypeName: string; year: number; allowance: number; taken: number; pending: number; remaining: number }
type Period = { leaveTypeId: string; startDate: string; endDate: string; reason: string | null };

export interface Leave {
  types(ctx: ErpContext): Promise<LeaveType[]>;
  createType(ctx: ErpContext, t: LeaveTypeFields): Promise<LeaveType>;
  updateType(ctx: ErpContext, id: string, t: Partial<LeaveTypeFields>): Promise<LeaveType>;
  requests(ctx: ErpContext): Promise<LeaveView[]>;
  request(ctx: ErpContext, r: Period & { employeeId?: string }): Promise<LeaveView>;
  /** Edits a request the workflow returned to its requester and sends it back in. */
  resubmit(ctx: ErpContext, id: string, r: Period): Promise<LeaveView>;
  cancel(ctx: ErpContext, id: string): Promise<LeaveView>;
  balances(ctx: ErpContext, q: { employeeId?: string; year?: number }): Promise<LeaveBalance[]>;
}
export const LEAVE = Symbol('LEAVE');

/** The server's date, ISO. shortcut: UTC, not the tenant's time zone; matters only around midnight. */
const today = () => new Date().toISOString().slice(0, 10);
const denied = (message: string) => apiError(403, 'PERMISSION_DENIED', message);
const changed = () => apiError(409, 'CONFLICT', 'the request changed meanwhile; reload it'); // also leaves the engine's transaction
const TYPE = 'hr.leave';

export function leave(tenantTx: TenantTx, hr: HrRepository, repo: LeaveRepository, workflow: WorkflowApi): Leave {
  const run = runner(tenantTx);
  workflow.register({
    code: TYPE, name: 'Leave request', feature: 'hr.leave', approvePermission: 'hr.leave.approve',
    subject: {
      async onFinal(tx, id, outcome, by) {
        if (!(await repo.setStatus(tx, id, 'pending', outcome === 'approved' ? 'approved' : 'rejected', { by: by.userId, note: by.comment }))) throw changed();
      },
      async onWithdrawn(tx, id) {
        if (!(await repo.setStatus(tx, id, 'pending', 'cancelled'))) throw changed();
      },
      onReturned: async () => {}, // stays pending while with the requester: its days still count
      summaries: async (tx, ids) => Object.fromEntries((await repo.summaries(tx, ids)).map((r) =>
        [r.id, { title: `${r.employeeName} · ${r.leaveTypeName} · ${r.startDate}–${r.endDate}`, route: '/hr/leave' }])),
    },
  });

  /** The caller's own active employee record, fresh from this transaction (not the cached context). */
  const me = async (tx: TxHandle, ctx: ErpContext) =>
    (UUID.test(ctx.subject.userId) && (await hr.whoIs(tx, ctx.subject.userId))?.employeeId) || null;

  const views = async (tx: TxHandle, ctx: ErpContext, rows: LeaveRow[]): Promise<LeaveView[]> => {
    const wf = await workflow.status(tx, ctx, TYPE, rows.map((r) => r.id));
    return rows.map((r) => {
      const { read: _r, write, approve: _a, manages: _m, ...rest } = r;
      const w = wf[r.id] ?? null;
      // Pending in a workflow: cancelling is the workflow's withdraw, so its rule decides.
      const canCancel = r.status === 'pending' && w ? w.canWithdraw : write && cancellable(r.status, r.startDate, today());
      return { ...rest, canCancel, workflow: w };
    });
  };
  /** One action's reader of single requests: the caller's scope first; the workflow's approvers and deciders
   *  (resolved at most once per action, and only when the scope misses) next. */
  const reader = (tx: TxHandle, ctx: ErpContext, self: string | null) => {
    let also: Promise<string[]> | undefined;
    const readable = async (id: string) => {
      const [r] = await repo.requests(tx, ctx, self, id);
      if (r) return r;
      also ??= workflow.visibleTo(tx, ctx, TYPE);
      const [v] = await repo.requests(tx, ctx, self, id, await also);
      if (!v) throw notFound('leave request');
      return v;
    };
    return { readable, viewOf: async (id: string) => (await views(tx, ctx, [await readable(id)]))[0] };
  };
  /** Period, overlap and balance checks for a request of `employeeId`; `own` is the request being edited, left out of both. */
  const checked = async (tx: TxHandle, employeeId: string, r: Period, own?: LeaveRow) => {
    const days = leavePeriod(r.startDate, r.endDate, r.startDate <= r.endDate ? await repo.holidays(tx, r.startDate, r.endDate) : []);
    // One request at a time per employee: the overlap and balance checks below hold until commit.
    assertEmployed({ status: (await repo.lockEmployee(tx, employeeId))! });
    const [type] = await repo.types(tx, r.leaveTypeId);
    if (!type) throw new HrInvalid('leave type not found');
    if (await repo.overlaps(tx, employeeId, r.startDate, r.endDate, own?.id)) throw new HrConflict('the period overlaps another pending or approved request');
    if (type.annualDays !== null) {
      const year = r.startDate.slice(0, 4);
      const u = (await repo.usage(tx, employeeId, Number(year))).get(type.id) ?? { taken: 0, pending: 0 };
      const ownDays = own && own.leaveTypeId === type.id && own.startDate.slice(0, 4) === year ? own.days : 0; // still pending under the old period
      assertWithinBalance(days, balance(type.annualDays, u.taken, u.pending - ownDays));
    }
    return { days, leaveTypeId: type.id };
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
      return views(tx, ctx, await repo.requests(tx, ctx, self, undefined, await workflow.visibleTo(tx, ctx, TYPE)));
    }),

    request: (ctx, r) => run(ctx, async (tx) => {
      const self = await me(tx, ctx);
      const e = await subject(tx, ctx, self, r.employeeId);
      if (!e.write) throw denied('the employee is outside your hr.leave.write scope');
      const { days, leaveTypeId } = await checked(tx, e.id, r);
      const id = await repo.insertRequest(tx, { employeeId: e.id, leaveTypeId, startDate: r.startDate, endDate: r.endDate, days, reason: r.reason });
      await workflow.submit(tx, ctx, TYPE, id, e.id); // blocked → 409, and the request is rolled back with it
      const [made] = await repo.requests(tx, ctx, self, id);
      if (!made) throw outOfScope('hr.leave.read');
      return (await views(tx, ctx, [made]))[0];
    }),

    resubmit: (ctx, id, r) => run(ctx, async (tx) => {
      const self = await me(tx, ctx);
      const read = reader(tx, ctx, self);
      const old = await read.readable(id);
      await workflow.lock(tx, TYPE, id); // workflow request before the leave row, as when the engine decides
      if (!(await workflow.status(tx, ctx, TYPE, [id]))[id]?.canEdit) throw denied('only the requester edits a request returned to them');
      const { days, leaveTypeId } = await checked(tx, old.employeeId, r, old);
      if (!(await repo.updateRequest(tx, id, { leaveTypeId, startDate: r.startDate, endDate: r.endDate, days, reason: r.reason }))) throw changed();
      await workflow.resubmit(tx, ctx, TYPE, id);
      return read.viewOf(id);
    }),

    cancel: (ctx, id) => run(ctx, async (tx) => {
      const self = await me(tx, ctx);
      const read = reader(tx, ctx, self);
      const r = await read.readable(id);
      // The workflow writes the leave row only after locking its own request (withdraw → onWithdrawn).
      const wf = r.status === 'pending' ? (await workflow.status(tx, ctx, TYPE, [id]))[id] : undefined;
      if (wf) {
        if (!wf.canWithdraw) throw denied('this request can no longer be withdrawn');
        await workflow.withdraw(tx, ctx, TYPE, id);
        return read.viewOf(id);
      }
      if (!r.write) throw denied('the employee is outside your hr.leave.write scope');
      assertTransition(r, 'cancelled', today());
      if (!(await repo.setStatus(tx, r.id, r.status, 'cancelled'))) throw new HrConflict('the request changed meanwhile; reload it');
      return read.viewOf(r.id);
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
