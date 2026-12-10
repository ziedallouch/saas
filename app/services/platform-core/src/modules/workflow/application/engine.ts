import type {
  AccessApi, DocumentType, ErpContext, Graph, PeopleDirectory, TxHandle, WorkflowApi, WorkflowLevel, WorkflowStatus,
} from '@erp/contracts';
import { apiError } from '../../../shared/errors';
import type { TenantTx } from '../../../shared/tenant-tx';
import { type Facts, levelApprovers } from '../domain/approvers';
import { choose, enter, mayWithdraw, WorkflowConflict, WorkflowDenied } from '../domain/flow';
import { defaultGraph } from '../domain/graph';
import type { DecisionRow, RequestRow, RequestStatus, WorkflowRepository } from './workflow.repository';

// The approval engine at runtime. Approvers are resolved live from HR and access facts on every read and
// decision (never snapshotted), so an org change shows at once. Only a current approver of the current
// level chooses a state, and never on their own request (levelApprovers removes the requester).
// Not visible → 404; visible but not allowed → 403; moved meanwhile → 409.

export interface InboxItem { requestId: string; documentType: string; documentId: string; title: string; route: string; level: string; since: string }
export interface Engine {
  decide(ctx: ErpContext, requestId: string, d: { revision: number; state: string; comment: string | null }): Promise<WorkflowStatus>;
  /** In-progress requests waiting for the caller's choice, across the entitled document types. */
  inbox(ctx: ErpContext): Promise<InboxItem[]>;
  /** Registered document types the tenant is entitled to. */
  types(ctx: ErpContext): DocumentType[];
  /** Tenant-admin: in-progress or returned requests nobody can move, across the entitled document types. */
  stuck(ctx: ErpContext): Promise<StuckItem[]>;
  /** Tenant-admin: return, move or cancel a stuck request; the only actions not taken by an approver. */
  recover(ctx: ErpContext, requestId: string, a: Recovery): Promise<WorkflowStatus>;
}
export interface StuckItem {
  requestId: string; documentType: string; documentId: string; title: string; route: string; stuck: true; revision: number; since: string;
  /** null: returned, with the requester. */
  level: { key: string; name: string } | null;
  /** The pinned version's levels: where an admin may move it. */
  levels: { key: string; name: string }[];
}
export type Recovery = { action: 'return' | 'cancel'; comment: string } | { action: 'move'; level: string; comment: string };
export const ENGINE = Symbol('ENGINE');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The caller's login as recorded on decisions; null for a non-uuid subject (service callers). */
export const loginOf = (ctx: ErpContext) => (UUID.test(ctx.subject.userId) ? ctx.subject.userId : null);
const CHANGED = 'the request changed meanwhile; reload it';
const notFound = () => apiError(404, 'NOT_FOUND', 'workflow request not found');

/** Configuring workflows and recovering requests: tenant-admin only, as roles (access/application/roles.ts). */
export function requireTenantAdmin(ctx: ErpContext) {
  if (!ctx.tenant?.admin) throw apiError(403, 'PERMISSION_DENIED', 'requires tenant-admin');
}

/** Domain refusals leave as the shared envelope, also through the caller's transaction. */
export const mapped = <T>(p: Promise<T>): Promise<T> => p.catch((e) => {
  if (e instanceof WorkflowConflict) throw apiError(409, 'CONFLICT', e.message);
  if (e instanceof WorkflowDenied) throw apiError(403, 'PERMISSION_DENIED', e.message);
  throw e;
});

type Loaded = { type: DocumentType; graph: Graph; facts: Facts; level: WorkflowLevel | undefined; approvers: string[]; orphaned: boolean };

export function engine(tenantTx: TenantTx, repo: WorkflowRepository, people: PeopleDirectory, access: AccessApi): WorkflowApi & Engine {
  const types = new Map<string, DocumentType>();
  const typeOf = (code: string) => {
    const t = types.get(code);
    if (!t) throw new Error(`document type ${code} is not registered`);
    return t;
  };
  const entitled = (ctx: ErpContext, code: string) => { const t = types.get(code); return !!t && !!ctx.tenant?.features.includes(t.feature); };
  const me = loginOf;
  /** The employee the request is for, through their login, or whoever filed it for them. */
  const isRequester = (ctx: ErpContext, r: RequestRow, f: Facts) => { const u = me(ctx); return u !== null && (u === f.requester.userId || u === r.filedBy); };
  const approversOf = (g: Graph, f: Facts) => (key: string) => levelApprovers(g.levels.find((l) => l.key === key)!.sources, g.settings, f);

  /** Live facts and versions for one call on `tx`; the type-wide parts are read once per call. */
  const reader = (tx: TxHandle) => {
    const versions = new Map<string, Promise<Graph>>();
    const holders = new Map<string, Promise<Facts['permissionHolders']>>();
    let members: Promise<Facts['roleMembers']> | undefined;
    const graphOf = (versionId: string) => {
      if (!versions.has(versionId)) versions.set(versionId, repo.version(tx, versionId).then((v) => v!.graph)); // composite FK: always there
      return versions.get(versionId)!;
    };
    const holdersOf = (permission: string) => {
      if (!holders.has(permission)) {
        holders.set(permission, access.permissionHolders(permission, tx).then(async (hs) => {
          const depts = await people.departmentsOf(hs.map((h) => h.userId), tx);
          return hs.map((h) => ({ userId: h.userId, scope: h.scope, departmentId: depts[h.userId] ?? null }));
        }));
      }
      return holders.get(permission)!;
    };
    const requesters = new Map<string, ReturnType<typeof people.requester>>();
    const requester = async (employeeId: string) => {
      if (!requesters.has(employeeId)) requesters.set(employeeId, people.requester(employeeId, tx));
      const r = await requesters.get(employeeId)!;
      if (!r) throw new WorkflowConflict('the requester is not an employee');
      return r;
    };
    /** `filer`: the request's filedBy, excluded from approving like the requester. */
    const facts = async (type: DocumentType, g: Graph, r: Awaited<ReturnType<typeof requester>>, filer: string | null): Promise<Facts> => {
      members ??= access.assignments(tx).then((a) => a.map(({ userId, roleId }) => ({ userId, roleId })));
      const named = [...g.levels.flatMap((l) => l.sources), ...(g.settings.fallback ?? [])].flatMap((s) => (s.kind === 'employees' ? s.employeeIds : []));
      return {
        requester: { employeeId: r.employeeId, userId: r.userId, managerUserId: r.managerUserId, filerUserId: filer }, chain: r.chain,
        permissionHolders: await holdersOf(type.approvePermission), roleMembers: await members,
        employeeUsers: await people.usersOf([...new Set(named)], tx),
      };
    };
    /** Someone can still correct a returned request: the requester's login (active employee) or the filer's, not disabled. */
    const canCorrect = async (rq: Awaited<ReturnType<typeof requester>>, filer: string | null) => {
      const logins = [rq.status === 'active' ? rq.userId : null, filer].filter((u): u is string => !!u);
      const off = await access.disabled(logins, tx);
      return logins.some((u) => !off.includes(u));
    };
    /** In progress or returned only: a final request has nothing to resolve live. */
    const load = async (r: RequestRow): Promise<Loaded> => {
      const type = typeOf(r.documentType);
      const graph = await graphOf(r.versionId);
      const rq = await requester(r.requesterEmployeeId);
      const f = await facts(type, graph, rq, r.filedBy);
      const level = r.status === 'in_progress' ? graph.levels.find((l) => l.key === r.level) : undefined;
      return {
        type, graph, facts: f, level, approvers: level ? levelApprovers(level.sources, graph.settings, f).users : [],
        orphaned: r.status === 'returned' && !(await canCorrect(rq, r.filedBy)),
      };
    };
    return { graphOf, requester, facts, load };
  };

  /** Current approvers who have not chosen yet at the request's level and revision. */
  const waiting = (r: RequestRow, x: Loaded, hs: DecisionRow[]) => {
    const chose = new Set(hs.filter((h) => h.action === 'choose' && h.revision === r.revision && h.level === r.level).map((h) => h.actor));
    return x.approvers.filter((u) => !chose.has(u));
  };
  /** Nobody can move it on (in progress, no approver left to choose; returned, nobody to correct it): only a tenant admin can. */
  const isStuck = (r: RequestRow, x: Loaded, hs: DecisionRow[]) => (r.status === 'in_progress' ? waiting(r, x, hs).length === 0 : x.orphaned);
  const anyChoice = (r: RequestRow, hs: DecisionRow[]) => hs.some((h) => h.action === 'choose' && h.revision === r.revision);
  const live = (r: RequestRow) => r.status === 'in_progress' || r.status === 'returned';

  // shortcut: one requester lookup per distinct requester of a live request; batch PeopleDirectory.requester if a leave list gets slow.
  const statuses = async (tx: TxHandle, ctx: ErpContext, rows: RequestRow[]) => {
    const read = reader(tx);
    const u = me(ctx);
    const all = await repo.decisions(tx, rows.map((r) => r.id));
    const out: Record<string, WorkflowStatus> = {};
    for (const r of rows) {
      const x = live(r) ? await read.load(r) : null;
      const graph = x?.graph ?? await read.graphOf(r.versionId);
      const hs = all.filter((h) => h.requestId === r.id);
      const open = x ? waiting(r, x, hs) : [];
      const mine = !!x && isRequester(ctx, r, x.facts);
      out[r.documentId] = {
        requestId: r.id, status: r.status, level: x?.level ? { key: x.level.key, name: x.level.name } : null,
        stuck: !!x && isStuck(r, x, hs),
        choices: x?.level && u && open.includes(u) ? x.level.states.map(({ key, name, comment }) => ({ key, name, comment })) : [],
        revision: r.revision, canEdit: mine && r.status === 'returned',
        canWithdraw: mine && mayWithdraw(graph.settings.withdraw, r.status, anyChoice(r, hs)),
        history: hs.map((h) => {
          const lv = graph.levels.find((l) => l.key === h.level);
          return { at: h.at.toISOString(), action: h.action, level: h.level, levelName: lv?.name ?? null, state: h.state, stateName: lv?.states.find((st) => st.key === h.state)?.name ?? null, actor: h.actor, comment: h.comment };
        }),
      };
    }
    return out;
  };

  const move = async (tx: TxHandle, r: RequestRow, to: { status: RequestStatus; level: string | null; returnedFrom?: string | null }) => {
    if (!(await repo.move(tx, r.id, r.revision, to))) throw new WorkflowConflict(CHANGED);
  };
  /** Puts the request where `enter` landed it and tells the owning module. */
  const land = async (tx: TxHandle, r: RequestRow, type: DocumentType, at: ReturnType<typeof enter>, by: { userId: string; comment: string | null }) => {
    if (at.kind === 'level') return move(tx, r, { status: 'in_progress', level: at.level });
    if (at.kind === 'requester') {
      await move(tx, r, { status: 'returned', level: null, returnedFrom: r.level });
      return type.subject.onReturned(tx, r.documentId);
    }
    await move(tx, r, { status: at.kind, level: null });
    await type.subject.onFinal(tx, r.documentId, at.kind, by);
  };
  /** Submit and resubmit must land on a level: skips alone never end a request (no human decided it). */
  const entry = (at: ReturnType<typeof enter>) => {
    if (at.kind === 'requester') throw new WorkflowConflict('the workflow sends this request straight back to the requester');
    if (at.kind !== 'level') throw new WorkflowConflict('every level was skipped; nobody can approve this request');
    return at;
  };
  /** A request locked for a requester action; 404 when absent, 403 when the caller is not its requester or filer. */
  const ownRequest = async (tx: TxHandle, ctx: ErpContext, code: string, documentId: string) => {
    const r = await repo.lockRequest(tx, code, documentId);
    if (!r) throw notFound();
    const x = await reader(tx).load(r);
    if (!isRequester(ctx, r, x.facts)) throw new WorkflowDenied('only the requester or whoever filed the request may do this');
    return { r, x };
  };

  return {
    register(type) {
      if (types.has(type.code)) throw new Error(`document type ${type.code} is registered twice`);
      types.set(type.code, type);
    },

    submit: (tx, ctx, code, documentId, requesterEmployeeId) => mapped((async () => {
      const type = typeOf(code);
      const by = me(ctx);
      await repo.ensureDefault(tx, code, defaultGraph(), by);
      const read = reader(tx);
      const rq = await read.requester(requesterEmployeeId);
      // The requester's department's workflow, else the nearest ancestor's, else the tenant-wide one.
      const assigned = new Map((await repo.assignments(tx, code)).map((a) => [a.departmentId, a.definitionId]));
      const definitionId = [...rq.chain.map((d) => d.departmentId), null].map((d) => assigned.get(d)).find(Boolean);
      const def = (await repo.definitions(tx, code)).find((d) => d.id === definitionId);
      if (!def?.latest) throw new WorkflowConflict('no published workflow applies to this request');
      const graph = (await repo.version(tx, def.latest.versionId))!.graph;
      const f = await read.facts(type, graph, rq, by);
      const at = entry(enter(graph, { kind: 'level', level: graph.levels[0].key }, approversOf(graph, f)));
      const id = await repo.insertRequest(tx, {
        documentType: code, documentId, versionId: def.latest.versionId, requesterEmployeeId, filedBy: by, status: 'in_progress', level: at.level,
      });
      await repo.insertDecision(tx, { requestId: id, revision: 0, level: at.level, state: null, action: 'submit', actor: by, comment: null });
    })()),

    lock: async (tx, code, documentId) => { await repo.lockRequest(tx, code, documentId); },

    resubmit: (tx, ctx, code, documentId) => mapped((async () => {
      const { r, x } = await ownRequest(tx, ctx, code, documentId);
      if (r.status !== 'returned') throw new WorkflowConflict(CHANGED);
      const levels = x.graph.levels;
      const from = x.graph.settings.resubmit === 'sender' && r.returnedFrom && levels.some((l) => l.key === r.returnedFrom) ? r.returnedFrom : levels[0].key;
      const at = entry(enter(x.graph, { kind: 'level', level: from }, approversOf(x.graph, x.facts)));
      await repo.insertDecision(tx, { requestId: r.id, revision: r.revision, level: at.level, state: null, action: 'resubmit', actor: me(ctx), comment: null });
      await land(tx, r, x.type, at, { userId: ctx.subject.userId, comment: null });
    })()),

    withdraw: (tx, ctx, code, documentId) => mapped((async () => {
      const { r, x } = await ownRequest(tx, ctx, code, documentId);
      if (!mayWithdraw(x.graph.settings.withdraw, r.status, anyChoice(r, await repo.decisions(tx, [r.id])))) {
        throw new WorkflowDenied('this request can no longer be withdrawn');
      }
      await move(tx, r, { status: 'withdrawn', level: null });
      await repo.insertDecision(tx, { requestId: r.id, revision: r.revision, level: r.level, state: null, action: 'withdraw', actor: me(ctx), comment: null });
      await x.type.subject.onWithdrawn(tx, documentId);
    })()),

    status: (tx, ctx, code, documentIds) => mapped((async () =>
      statuses(tx, ctx, await repo.requests(tx, { documentType: code, documentIds })))()),

    // shortcut: resolves every in-progress request per call; add an approver index when a tenant has thousands in flight.
    visibleTo: (tx, ctx, code) => mapped((async () => {
      const u = me(ctx);
      if (!u) return [];
      const out = new Set(await repo.decidedBy(tx, code, u));
      const read = reader(tx);
      for (const r of await repo.requests(tx, { documentType: code, statuses: ['in_progress'] })) {
        if ((await read.load(r)).approvers.includes(u)) out.add(r.documentId);
      }
      return [...out];
    })()),

    decide: (ctx, requestId, d) => mapped(tenantTx.run(ctx, async (tx) => {
      const r = await repo.lockRequestById(tx, requestId);
      if (!r || !entitled(ctx, r.documentType)) throw notFound();
      // Before visibility: an approver who lost the race must hear "changed", not "not found".
      if (r.revision !== d.revision) throw new WorkflowConflict(CHANGED);
      const x = await reader(tx).load(r);
      const u = me(ctx);
      const hs = await repo.decisions(tx, [r.id]);
      if (!u || !(x.approvers.includes(u) || isRequester(ctx, r, x.facts) || hs.some((h) => h.actor === u))) throw notFound();
      if (!x.level) throw new WorkflowConflict(CHANGED);
      const prior = hs.filter((h) => h.action === 'choose' && h.revision === r.revision && h.level === r.level).map((h) => ({ actor: h.actor!, state: h.state! }));
      const res = choose(x.level, d.state, u, d.comment, x.approvers, prior);
      await repo.insertDecision(tx, { requestId: r.id, revision: r.revision, level: r.level, state: d.state, action: 'choose', actor: u, comment: d.comment });
      if (res.fired) await land(tx, r, x.type, enter(x.graph, res.to, approversOf(x.graph, x.facts)), { userId: u, comment: d.comment });
      const after = (await repo.lockRequestById(tx, r.id))!;
      return (await statuses(tx, ctx, [after]))[after.documentId];
    })),

    inbox: (ctx) => mapped(tenantTx.run(ctx, async (tx) => {
      const u = me(ctx);
      if (!u) return [];
      const read = reader(tx);
      const items: InboxItem[] = [];
      for (const type of types.values()) {
        if (!entitled(ctx, type.code)) continue;
        // shortcut: resolves every in-progress request per call; add an approver index when a tenant has thousands in flight.
        const rows = await repo.requests(tx, { documentType: type.code, statuses: ['in_progress'] });
        const all = await repo.decisions(tx, rows.map((r) => r.id));
        const mine: { r: RequestRow; level: string }[] = [];
        for (const r of rows) {
          const x = await read.load(r);
          if (waiting(r, x, all.filter((h) => h.requestId === r.id)).includes(u)) mine.push({ r, level: x.level!.name });
        }
        if (!mine.length) continue;
        const sums = await type.subject.summaries(tx, mine.map(({ r }) => r.documentId));
        for (const { r, level } of mine) {
          const s = sums[r.documentId] ?? { title: type.name, route: '' };
          items.push({ requestId: r.id, documentType: type.code, documentId: r.documentId, title: s.title, route: s.route, level, since: r.updatedAt.toISOString() });
        }
      }
      return items;
    })),

    types: (ctx) => [...types.values()].filter((t) => entitled(ctx, t.code)),

    stuck: async (ctx) => {
      requireTenantAdmin(ctx);
      return mapped(tenantTx.run(ctx, async (tx) => {
        const read = reader(tx);
        const items: StuckItem[] = [];
        for (const type of types.values()) {
          if (!entitled(ctx, type.code)) continue;
          // shortcut: resolves every live request per call, like the inbox.
          const rows = await repo.requests(tx, { documentType: type.code, statuses: ['in_progress', 'returned'] });
          const all = await repo.decisions(tx, rows.map((r) => r.id));
          const found: { r: RequestRow; x: Loaded }[] = [];
          for (const r of rows) {
            const x = await read.load(r);
            if (isStuck(r, x, all.filter((h) => h.requestId === r.id))) found.push({ r, x });
          }
          if (!found.length) continue;
          const sums = await type.subject.summaries(tx, found.map(({ r }) => r.documentId));
          for (const { r, x } of found) {
            const s = sums[r.documentId] ?? { title: type.name, route: '' };
            items.push({
              requestId: r.id, documentType: type.code, documentId: r.documentId, title: s.title, route: s.route, stuck: true,
              revision: r.revision, since: r.updatedAt.toISOString(),
              level: r.level ? { key: r.level, name: x.level?.name ?? r.level } : null, levels: x.graph.levels.map(({ key, name }) => ({ key, name })),
            });
          }
        }
        return items;
      }));
    },

    recover: async (ctx, requestId, a) => {
      requireTenantAdmin(ctx);
      return mapped(tenantTx.run(ctx, async (tx) => {
        const r = await repo.lockRequestById(tx, requestId);
        if (!r || !entitled(ctx, r.documentType)) throw notFound();
        const x = await reader(tx).load(r);
        if (!isStuck(r, x, await repo.decisions(tx, [r.id]))) throw new WorkflowConflict('only a stuck request can be recovered');
        if (a.action === 'move') {
          const to = x.graph.levels.find((l) => l.key === a.level);
          if (!to) throw apiError(400, 'INVALID_REQUEST', `this request's workflow has no level "${a.level}"`);
          // Lands on the chosen level itself, no skip-following: the admin picked it.
          if (approversOf(x.graph, x.facts)(to.key).users.length === 0) throw new WorkflowConflict(`level "${to.name}" has no approver for this request`);
          await move(tx, r, { status: 'in_progress', level: to.key });
        } else if (a.action === 'return') {
          if (r.status === 'returned') throw new WorkflowConflict('the request is already with the requester');
          await move(tx, r, { status: 'returned', level: null, returnedFrom: r.level });
          await x.type.subject.onReturned(tx, r.documentId);
        } else {
          await move(tx, r, { status: 'withdrawn', level: null });
          await x.type.subject.onWithdrawn(tx, r.documentId);
        }
        await repo.insertDecision(tx, { requestId: r.id, revision: r.revision, level: r.level, state: null, action: `admin_${a.action}`, actor: me(ctx), comment: a.comment });
        const after = (await repo.lockRequestById(tx, r.id))!;
        return (await statuses(tx, ctx, [after]))[after.documentId];
      }));
    },
  };
}
