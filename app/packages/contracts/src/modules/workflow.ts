export type Source =
  | { kind: 'direct_manager' }
  | { kind: 'department_manager' }
  | { kind: 'approve_permission' }
  | { kind: 'roles'; roleIds: string[] }
  | { kind: 'employees'; employeeIds: string[] };
export type Destination =
  | { kind: 'level'; level: string }
  | { kind: 'requester' }
  | { kind: 'approved' }
  | { kind: 'refused' };
export interface WorkflowState {
  key: string;
  name: string;
  fires: 'any' | 'all';
  comment: 'required' | 'optional';
  to: Destination;
}
export interface WorkflowLevel {
  key: string;
  name: string;
  sources: Source[];
  states: WorkflowState[];
}
export interface WorkflowSettings {
  selfOnly: 'escalate' | 'skip' | 'block';
  fallback: Source[] | null; // null = block
  resubmit: 'first' | 'sender';
  withdraw: 'before_first_decision' | 'until_final' | 'never';
}
/** levels[0] is the entry level. */
export interface Graph {
  levels: WorkflowLevel[];
  settings: WorkflowSettings;
}
