import type { Source, WorkflowSettings } from '@erp/contracts';

export interface Facts {
  /** filerUserId: whoever filed the request for the requester; excluded from approving it like the requester (separation of duties). */
  requester: { employeeId: string; userId: string | null; managerUserId: string | null; filerUserId?: string | null };
  /** The requester's department first, then each ancestor to the root. */
  chain: { departmentId: string; managerEmployeeId: string | null; managerUserId: string | null }[];
  /** Holders of the document type's approve permission, widest scope; departmentId from their employee record (null: none). */
  permissionHolders: { userId: string; scope: 'self' | 'department' | 'tenant'; departmentId: string | null }[];
  roleMembers: { userId: string; roleId: string }[];
  employeeUsers: Record<string, string | null>; // employeeId → userId
}

/** The logins that count as the request's own side: the requester and whoever filed it. */
const selves = (f: Facts) => new Set([f.requester.userId, f.requester.filerUserId].filter((u): u is string => !!u));

/** Nearest department manager up the chain, skipping the requester and the filer; null when none or the manager has no login. */
function departmentManager(f: Facts): string | null {
  for (const d of f.chain) {
    if (d.managerEmployeeId === null && d.managerUserId === null) continue;
    const self = d.managerEmployeeId === f.requester.employeeId
      || (d.managerUserId !== null && selves(f).has(d.managerUserId));
    if (self) continue;
    return d.managerUserId; // a manager without a login is never named; do not look further up
  }
  return null;
}

/** Approve-permission holders whose scope covers the requester ('self' covers only oneself: never). */
function coveringHolders(f: Facts): Set<string> {
  const depts = new Set(f.chain.map((d) => d.departmentId));
  return new Set(f.permissionHolders
    .filter((h) => h.scope === 'tenant' || (h.scope === 'department' && h.departmentId !== null && depts.has(h.departmentId)))
    .map((h) => h.userId));
}

/** The users the sources name, requester included; no scope or self checks yet. */
export function named(sources: Source[], f: Facts): Set<string> {
  const out = new Set<string>();
  for (const s of sources) {
    switch (s.kind) {
      case 'direct_manager':
        if (f.requester.managerUserId) out.add(f.requester.managerUserId);
        break;
      case 'department_manager': {
        const u = departmentManager(f);
        if (u) out.add(u);
        break;
      }
      case 'approve_permission':
        coveringHolders(f).forEach((u) => out.add(u));
        break;
      case 'roles': {
        const covering = coveringHolders(f);
        for (const m of f.roleMembers) if (s.roleIds.includes(m.roleId) && covering.has(m.userId)) out.add(m.userId);
        break;
      }
      case 'employees':
        for (const id of s.employeeIds) { const u = f.employeeUsers[id]; if (u) out.add(u); }
        break;
    }
  }
  return out;
}

export type LevelApprovers =
  | { users: string[]; via: 'sources' | 'escalated' | 'fallback' }
  | { users: []; why: 'self_only_block' | 'self_only_skip' | 'nobody' };

/** The level's approvers after removing the requester and the filer, and applying selfOnly / fallback. */
export function levelApprovers(sources: Source[], settings: WorkflowSettings, f: Facts): LevelApprovers {
  const me = selves(f);
  const others = (set: Set<string>) => [...set].filter((u) => !me.has(u)).sort();
  const first = named(sources, f);

  const users = others(first);
  if (users.length > 0) return { users, via: 'sources' };

  if (first.size > 0) { // only the requester and/or the filer were named
    if (settings.selfOnly === 'skip') return { users: [], why: 'self_only_skip' };
    if (settings.selfOnly === 'escalate') {
      const dm = f.requester.managerUserId;
      const up = dm && !me.has(dm) ? dm : departmentManager(f); // bad data: own manager = self; never the filer
      if (up && !me.has(up)) return { users: [up], via: 'escalated' };
    }
    return { users: [], why: 'self_only_block' };
  }

  if (settings.fallback === null) return { users: [], why: 'nobody' };
  const fb = others(named(settings.fallback, f));
  return fb.length > 0 ? { users: fb, via: 'fallback' } : { users: [], why: 'nobody' };
}
