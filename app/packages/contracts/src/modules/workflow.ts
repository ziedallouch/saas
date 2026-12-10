import type { ErpContext } from '../index';
import type { TxHandle } from './tx';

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

/** What the module owning a document type does when its request moves; called in the engine's transaction. */
export interface WorkflowSubject {
  onFinal(tx: TxHandle, documentId: string, outcome: 'approved' | 'refused', by: { userId: string; comment: string | null }): Promise<void>;
  onReturned(tx: TxHandle, documentId: string): Promise<void>;
  onWithdrawn(tx: TxHandle, documentId: string): Promise<void>;
  summaries(tx: TxHandle, documentIds: string[]): Promise<Record<string, { title: string; route: string }>>;
}
export interface DocumentType { code: string; name: string; feature: string; approvePermission: string; subject: WorkflowSubject }
export interface WorkflowStatus {
  requestId: string; status: 'in_progress' | 'returned' | 'approved' | 'refused' | 'withdrawn';
  level: { key: string; name: string } | null; stuck: boolean;
  /** The current level's states, non-empty only when the caller may choose now. */
  choices: { key: string; name: string; comment: 'required' | 'optional' }[];
  revision: number; canEdit: boolean; canWithdraw: boolean;
  history: { at: string; action: string; level: string | null; levelName: string | null; state: string | null; stateName: string | null; actor: string | null; comment: string | null }[];
}
/** The approval engine, called inside the caller's tenant transaction. */
export interface WorkflowApi {
  register(type: DocumentType): void;
  /** Throws a 409 AppError naming the blocked level; the caller's transaction then rolls back. */
  submit(tx: TxHandle, ctx: ErpContext, type: string, documentId: string, requesterEmployeeId: string): Promise<void>;
  /** Locks the document's request until commit. Call it before writing the document in an action that then
   *  calls the engine, so locks are always taken workflow request → document (the engine's own order). */
  lock(tx: TxHandle, type: string, documentId: string): Promise<void>;
  resubmit(tx: TxHandle, ctx: ErpContext, type: string, documentId: string): Promise<void>;
  withdraw(tx: TxHandle, ctx: ErpContext, type: string, documentId: string): Promise<void>;
  status(tx: TxHandle, ctx: ErpContext, type: string, documentIds: string[]): Promise<Record<string, WorkflowStatus>>;
  /** Documents the caller sees as a current approver or past decider (the module adds its own read rules). */
  visibleTo(tx: TxHandle, ctx: ErpContext, type: string): Promise<string[]>;
}
export const WORKFLOW_API = Symbol('WORKFLOW_API');
