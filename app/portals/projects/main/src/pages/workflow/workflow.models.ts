// Mirrors app/packages/contracts/src/modules/workflow.ts (the portal cannot import the contracts package).
export type Source =
    | { kind: 'direct_manager' }
    | { kind: 'department_manager' }
    | { kind: 'approve_permission' }
    | { kind: 'roles'; roleIds: string[] }
    | { kind: 'employees'; employeeIds: string[] };
export type Destination = { kind: 'level'; level: string } | { kind: 'requester' } | { kind: 'approved' } | { kind: 'refused' };
export interface WorkflowState { key: string; name: string; fires: 'any' | 'all'; comment: 'required' | 'optional'; to: Destination }
export interface WorkflowLevel { key: string; name: string; sources: Source[]; states: WorkflowState[] }
export interface WorkflowSettings {
    selfOnly: 'escalate' | 'skip' | 'block';
    fallback: Source[] | null;
    resubmit: 'first' | 'sender';
    withdraw: 'before_first_decision' | 'until_final' | 'never';
}
/** levels[0] is the entry level. */
export interface Graph { levels: WorkflowLevel[]; settings: WorkflowSettings }

export interface WorkflowChoice { key: string; name: string; comment: 'required' | 'optional' }
export interface WorkflowHistoryEntry {
    at: string; action: string; level: string | null; levelName: string | null; state: string | null; stateName: string | null; actor: string | null; comment: string | null;
}
export interface WorkflowStatus {
    requestId: string;
    status: 'in_progress' | 'returned' | 'approved' | 'refused' | 'withdrawn';
    level: { key: string; name: string } | null;
    stuck: boolean;
    /** The current level's states, non-empty only when the caller may choose now. */
    choices: WorkflowChoice[];
    revision: number;
    canEdit: boolean;
    canWithdraw: boolean;
    history: WorkflowHistoryEntry[];
}

export interface InboxItem { requestId: string; documentType: string; documentId: string; title: string; route: string; level: string; since: string }
export interface StuckItem {
    requestId: string; documentType: string; documentId: string; title: string; route: string; stuck: true; revision: number; since: string;
    /** null: returned, with the requester (nobody left to correct it). */
    level: { key: string; name: string } | null;
    /** The pinned version's levels: where an admin may move it. */
    levels: { key: string; name: string }[];
}
export interface DefinitionView {
    id: string; documentType: string; name: string; draft: Graph | null;
    latest: { versionId: string; number: number; graph: Graph } | null;
}
export interface Directory {
    employees: { id: string; name: string }[];
    departments: { id: string; name: string; parentId: string | null }[];
    roles: { id: string; name: string; permissions: string[] }[];
}
export interface Assignment { departmentId: string | null; definitionId: string }
export interface DocumentTypeView { code: string; name: string; approvePermission: string }

type Option<T> = { label: string; value: T }[];
export const SELF_ONLY: Option<WorkflowSettings['selfOnly']> = [
    { label: "Escalate to the requester's manager", value: 'escalate' },
    { label: 'Skip the level', value: 'skip' },
    { label: 'Block', value: 'block' }
];
export const RESUBMIT: Option<WorkflowSettings['resubmit']> = [
    { label: 'Restart at the first level', value: 'first' },
    { label: 'Return to the level that sent it back', value: 'sender' }
];
export const WITHDRAW: Option<WorkflowSettings['withdraw']> = [
    { label: 'Until the first decision', value: 'before_first_decision' },
    { label: 'Until the final decision', value: 'until_final' },
    { label: 'Never', value: 'never' }
];
export const FIRES: Option<WorkflowState['fires']> = [
    { label: 'Any one approver', value: 'any' },
    { label: 'All approvers', value: 'all' }
];
export const COMMENT: Option<WorkflowState['comment']> = [
    { label: 'Comment required', value: 'required' },
    { label: 'Comment optional', value: 'optional' }
];
export const SOURCES: { kind: Source['kind']; label: string }[] = [
    { kind: 'direct_manager', label: "The requester's direct manager" },
    { kind: 'department_manager', label: "The manager of the requester's department" },
    { kind: 'approve_permission', label: 'Anyone holding the approve permission' },
    { kind: 'roles', label: 'Holders of these roles' },
    { kind: 'employees', label: 'These employees' }
];
