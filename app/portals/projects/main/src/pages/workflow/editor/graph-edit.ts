import { Destination, WorkflowLevel, WorkflowState } from '../workflow.models';

/** A graph key (^[a-z0-9_]{1,32}$) from a name, unique among `taken`. Keys are never shown and never change on rename. */
export function keyFor(name: string, taken: string[]): string {
    const base = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 28) || 'k';
    let key = base;
    for (let i = 2; taken.includes(key); i++) key = `${base}_${i}`;
    return key;
}

/** The spec's default comment rule: required when the line refuses or sends back to the requester. */
export const newState = (name: string, to: Destination, taken: string[]): WorkflowState => ({
    key: keyFor(name, taken), name, fires: 'any', comment: to.kind === 'refused' || to.kind === 'requester' ? 'required' : 'optional', to
});

/** A level with the spec's default states; sources are left for the admin (publish needs at least one). */
export function newLevel(name: string, taken: string[]): WorkflowLevel {
    const states: WorkflowState[] = [];
    for (const [n, to] of [['Approved', { kind: 'approved' }], ['Refused', { kind: 'refused' }], ['To correct', { kind: 'requester' }]] as const)
        states.push(newState(n, to, states.map((s) => s.key)));
    return { key: keyFor(name, taken), name, sources: [], states };
}

/** A "goes to" dropdown value; levels are `level:<key>`. */
export const destValue = (d: Destination) => (d.kind === 'level' ? `level:${d.level}` : d.kind);
export const destOf = (v: string): Destination =>
    v.startsWith('level:') ? { kind: 'level', level: v.slice(6) } : { kind: v as 'requester' | 'approved' | 'refused' };
