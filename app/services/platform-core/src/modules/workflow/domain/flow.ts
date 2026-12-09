import type { Destination, Graph, WorkflowLevel, WorkflowSettings } from '@erp/contracts';
import type { LevelApprovers } from './approvers';

export class WorkflowConflict extends Error {} // → 409
export class WorkflowDenied extends Error {} // → 403

/** An approver's choice. `prior` = earlier choices at this level and revision. */
export function choose(
  level: WorkflowLevel, stateKey: string, actor: string, comment: string | null,
  approvers: string[], prior: { actor: string; state: string }[],
): { fired: false } | { fired: true; to: Destination } {
  const state = level.states.find((s) => s.key === stateKey);
  if (!state) throw new WorkflowConflict(`level "${level.name}" has no state "${stateKey}"`);
  if (!approvers.includes(actor)) throw new WorkflowDenied('you are not an approver of this level');
  if (prior.some((p) => p.actor === actor)) throw new WorkflowDenied('you already chose at this level');
  if (state.comment === 'required' && !comment?.trim()) throw new WorkflowDenied(`a comment is required for "${state.name}"`);
  if (state.fires === 'any') return { fired: true, to: state.to };
  const chose = new Set(prior.filter((p) => p.state === stateKey).map((p) => p.actor));
  chose.add(actor);
  return approvers.every((u) => chose.has(u)) ? { fired: true, to: state.to } : { fired: false };
}

type Landing = { kind: 'level'; level: string } | { kind: 'requester' } | { kind: 'approved' } | { kind: 'refused' };

/** Where a request lands when sent to `to`; a skip follows the level's first state's line. */
export function enter(g: Graph, to: Destination, approvers: (levelKey: string) => LevelApprovers): Landing {
  const visited = new Set<string>();
  let at = to;
  for (;;) {
    if (at.kind !== 'level') return at;
    const key = at.level;
    const level = g.levels.find((l) => l.key === key);
    if (!level) throw new WorkflowConflict(`unknown level "${key}"`);
    if (visited.has(level.key)) throw new WorkflowConflict(`level "${level.name}" is skipped in a loop`);
    visited.add(level.key);
    const a = approvers(level.key);
    if (a.users.length > 0) return { kind: 'level', level: level.key };
    const why = 'why' in a ? a.why : 'nobody';
    if (why === 'self_only_skip') { at = level.states[0].to; continue; }
    throw new WorkflowConflict(why === 'self_only_block'
      ? `level "${level.name}": the requester or whoever filed the request is its only approver`
      : `level "${level.name}" has no approver for this request`);
  }
}

export function mayWithdraw(setting: WorkflowSettings['withdraw'], status: string, anyChoice: boolean): boolean {
  if (status !== 'in_progress' && status !== 'returned') return false;
  return setting === 'until_final' || (setting === 'before_first_decision' && !anyChoice);
}
