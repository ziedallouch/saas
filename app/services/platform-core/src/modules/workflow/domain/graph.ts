import type { Graph } from '@erp/contracts';

export function defaultGraph(): Graph {
  return {
    levels: [{
      key: 'l1', name: 'Approval',
      sources: [{ kind: 'direct_manager' }, { kind: 'department_manager' }, { kind: 'approve_permission' }],
      states: [
        { key: 'approved', name: 'Approved', fires: 'any', comment: 'optional', to: { kind: 'approved' } },
        { key: 'refused', name: 'Refused', fires: 'any', comment: 'required', to: { kind: 'refused' } },
        { key: 'correct', name: 'To correct', fires: 'any', comment: 'required', to: { kind: 'requester' } },
      ],
    }],
    settings: { selfOnly: 'escalate', fallback: null, resubmit: 'first', withdraw: 'until_final' },
  };
}

/** Messages that block publishing; empty = valid. */
export function validateGraph(g: Graph): string[] {
  if (g.levels.length === 0) return ['a workflow needs at least one level'];
  const errs: string[] = [];
  const index = new Map<string, number>();
  g.levels.forEach((l, i) => { if (!index.has(l.key)) index.set(l.key, i); });
  const seen = new Set<string>();
  // edges[i] = levels a line from level i leads to. "requester" adds none: the entry level is always reached, and a
  // correction is no way out (with resubmit "sender" it comes straight back), so it never counts as reaching a final.
  const edges: Set<number>[] = g.levels.map(() => new Set<number>());
  const final = g.levels.map(() => false);

  g.levels.forEach((l, i) => {
    if (!l.name.trim()) errs.push('a level has no name');
    if (seen.has(l.key)) errs.push(`duplicate level key "${l.key}"`);
    seen.add(l.key);
    if (l.sources.length === 0) errs.push(`level "${l.name}" needs at least one approver source`);
    for (const s of l.sources) {
      if (s.kind === 'roles' && s.roleIds.length === 0) errs.push(`level "${l.name}" has a roles source with no roles`);
      if (s.kind === 'employees' && s.employeeIds.length === 0) errs.push(`level "${l.name}" has an employees source with no employees`);
    }
    if (l.states.length === 0) errs.push(`level "${l.name}" needs at least one state`);
    if (l.states.filter((s) => s.fires === 'all').length > 1) errs.push(`level "${l.name}" has more than one "all" state`);
    const stateKeys = new Set<string>();
    for (const s of l.states) {
      if (!s.name.trim()) errs.push(`a state of "${l.name}" has no name`);
      if (stateKeys.has(s.key)) errs.push(`duplicate state key "${s.key}" in "${l.name}"`);
      stateKeys.add(s.key);
      if (s.to.kind === 'level') {
        const target = index.get(s.to.level);
        if (target === undefined) errs.push(`state "${s.name}" of "${l.name}" goes to an unknown level`);
        else edges[i].add(target);
      } else if (s.to.kind !== 'requester') final[i] = true;
    }
  });

  const reached = new Set([0]);
  const queue = [0];
  for (let n = queue.pop(); n !== undefined; n = queue.pop()) {
    for (const m of edges[n]) if (!reached.has(m)) { reached.add(m); queue.push(m); }
  }
  g.levels.forEach((l, i) => { if (!reached.has(i)) errs.push(`level "${l.name}" cannot be reached`); });

  // reverse reachability, by fixpoint: a level is fine if it has a final line or a line to a fine level
  const ok = new Set(final.flatMap((f, i) => (f ? [i] : [])));
  for (let grew = true; grew; ) {
    grew = false;
    edges.forEach((e, i) => {
      if (!ok.has(i) && [...e].some((m) => ok.has(m))) { ok.add(i); grew = true; }
    });
  }
  g.levels.forEach((l, i) => { if (!ok.has(i)) errs.push(`level "${l.name}" never reaches a final decision`); });
  return errs;
}
