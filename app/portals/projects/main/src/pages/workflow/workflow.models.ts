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
export interface StuckItem { requestId: string; documentType: string; documentId: string; title: string; route: string; stuck: true; revision: number; since: string }
export interface DefinitionView {
    id: string; documentType: string; name: string; draft: Graph | null;
    latest: { versionId: string; number: number; graph: Graph } | null;
}
export interface Directory {
    employees: { id: string; name: string }[];
    departments: { id: string; name: string; parentId: string | null }[];
    roles: { id: string; name: string }[];
}
export interface Assignment { departmentId: string | null; definitionId: string }
