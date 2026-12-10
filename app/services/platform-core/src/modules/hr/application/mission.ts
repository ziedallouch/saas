import type { ErpContext, TxHandle, WorkflowApi, WorkflowStatus } from '@erp/contracts';
import { apiError } from '../../../shared/errors';
import type { TenantTx } from '../../../shared/tenant-tx';
import { assertEmployed, HrConflict, HrInvalid } from '../domain/hr';
import { notFound, outOfScope, runner, UUID } from './hr';
import type { HrRepository } from './hr.repository';
import type { MissionFields, MissionOrder, MissionRepository, MissionRow } from './mission.repository';

// HR feature hr.mission: mission orders, approved through the workflow engine (document type hr.mission).
// Access mirrors leave: the hr.mission.* scope over the employee, their direct manager reads, and the
// workflow's approvers and deciders read the missions they act on. Not readable → 404; readable but not allowed → 403.

export type MissionView = MissionOrder & { canCancel: boolean; workflow: WorkflowStatus | null };

export interface Missions {
  list(ctx: ErpContext): Promise<MissionView[]>;
  create(ctx: ErpContext, m: MissionFields & { employeeId?: string }): Promise<MissionView>;
  /** Edits a mission the workflow returned to its requester and sends it back in. */
  resubmit(ctx: ErpContext, id: string, m: MissionFields): Promise<MissionView>;
  /** Withdraws a pending mission, as the workflow allows. */
  cancel(ctx: ErpContext, id: string): Promise<MissionView>;
}
export const MISSIONS = Symbol('MISSIONS');

const denied = (message: string) => apiError(403, 'PERMISSION_DENIED', message);
const changed = () => apiError(409, 'CONFLICT', 'the mission changed meanwhile; reload it');
const TYPE = 'hr.mission';

export function missions(tenantTx: TenantTx, hr: HrRepository, repo: MissionRepository, workflow: WorkflowApi): Missions {
  const run = runner(tenantTx);
  workflow.register({
    code: TYPE, name: 'Mission order', feature: 'hr.mission', approvePermission: 'hr.mission.approve',
    subject: {
      async onFinal(tx, id, outcome, by) {
        if (!(await repo.setStatus(tx, id, 'pending', outcome === 'approved' ? 'approved' : 'rejected', { by: by.userId, note: by.comment }))) throw changed();
      },
      async onWithdrawn(tx, id) {
        if (!(await repo.setStatus(tx, id, 'pending', 'cancelled'))) throw changed();
      },
      onReturned: async () => {},
      summaries: async (tx, ids) => Object.fromEntries((await repo.summaries(tx, ids)).map((m) =>
        [m.id, { title: `${m.employeeName} · ${m.destination} · ${m.startDate}–${m.endDate}`, route: '/hr/missions' }])),
    },
  });

  const me = async (tx: TxHandle, ctx: ErpContext) =>
    (UUID.test(ctx.subject.userId) && (await hr.whoIs(tx, ctx.subject.userId))?.employeeId) || null;

  const views = async (tx: TxHandle, ctx: ErpContext, rows: MissionRow[]): Promise<MissionView[]> => {
    const wf = await workflow.status(tx, ctx, TYPE, rows.map((r) => r.id));
    return rows.map(({ read: _r, write: _w, ...m }) => {
      const w = wf[m.id] ?? null;
      return { ...m, canCancel: m.status === 'pending' && !!w?.canWithdraw, workflow: w };
    });
  };
  const readable = async (tx: TxHandle, ctx: ErpContext, self: string | null, id: string) => {
    const [r] = await repo.missions(tx, ctx, self, id);
    if (r) return r;
    const [v] = await repo.missions(tx, ctx, self, id, await workflow.visibleTo(tx, ctx, TYPE));
    if (!v) throw notFound('mission order');
    return v;
  };
  const viewOf = async (tx: TxHandle, ctx: ErpContext, self: string | null, id: string) => (await views(tx, ctx, [await readable(tx, ctx, self, id)]))[0];
  /** Period and overlap checks for a mission of `employeeId`; `ownId` is the mission being edited. */
  const checked = async (tx: TxHandle, employeeId: string, m: MissionFields, ownId?: string) => {
    if (m.endDate < m.startDate) throw new HrInvalid('end date is before start date');
    assertEmployed({ status: (await repo.lockEmployee(tx, employeeId))! });
    if (await repo.overlaps(tx, employeeId, m.startDate, m.endDate, ownId)) throw new HrConflict('the period overlaps another pending or approved mission');
  };

  return {
    list: (ctx) => run(ctx, async (tx) => {
      const self = await me(tx, ctx);
      return views(tx, ctx, await repo.missions(tx, ctx, self, undefined, await workflow.visibleTo(tx, ctx, TYPE)));
    }),

    create: (ctx, m) => run(ctx, async (tx) => {
      const self = await me(tx, ctx);
      const employeeId = m.employeeId ?? self;
      if (!employeeId) throw notFound('employee record for this login');
      const e = await repo.employee(tx, ctx, self, employeeId);
      if (!e || !(e.read || e.write)) throw notFound('employee');
      if (!e.write) throw denied('the employee is outside your hr.mission.write scope');
      const fields = { destination: m.destination, purpose: m.purpose, startDate: m.startDate, endDate: m.endDate };
      await checked(tx, employeeId, fields);
      const id = await repo.insert(tx, { employeeId, ...fields });
      await workflow.submit(tx, ctx, TYPE, id, employeeId); // blocked → 409, and the mission is rolled back with it
      const [made] = await repo.missions(tx, ctx, self, id);
      if (!made) throw outOfScope('hr.mission.read');
      return (await views(tx, ctx, [made]))[0];
    }),

    resubmit: (ctx, id, m) => run(ctx, async (tx) => {
      const self = await me(tx, ctx);
      const old = await readable(tx, ctx, self, id);
      await workflow.lock(tx, TYPE, id); // workflow request before the mission row, as when the engine decides
      if (!(await workflow.status(tx, ctx, TYPE, [id]))[id]?.canEdit) throw denied('only the requester edits a mission returned to them');
      await checked(tx, old.employeeId, m, id);
      if (!(await repo.update(tx, id, m))) throw changed();
      await workflow.resubmit(tx, ctx, TYPE, id);
      return viewOf(tx, ctx, self, id);
    }),

    cancel: (ctx, id) => run(ctx, async (tx) => {
      const self = await me(tx, ctx);
      await readable(tx, ctx, self, id);
      const wf = (await workflow.status(tx, ctx, TYPE, [id]))[id];
      if (!wf?.canWithdraw) throw denied('this mission can no longer be withdrawn');
      await workflow.withdraw(tx, ctx, TYPE, id);
      return viewOf(tx, ctx, self, id);
    }),
  };
}
