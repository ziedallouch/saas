import type { Graph, TxHandle } from '@erp/contracts';

export type DefinitionRow = {
  id: string; documentType: string; name: string; draft: Graph | null;
  latest: { versionId: string; number: number } | null;
};
export type RequestStatus = 'in_progress' | 'returned' | 'approved' | 'refused' | 'withdrawn';
export type RequestRow = {
  id: string; documentType: string; documentId: string; versionId: string; requesterEmployeeId: string;
  filedBy: string | null; status: RequestStatus; level: string | null; returnedFrom: string | null;
  revision: number; createdAt: Date; updatedAt: Date;
};
export type DecisionAction = 'submit' | 'resubmit' | 'choose' | 'withdraw' | 'admin_return' | 'admin_move' | 'admin_cancel';
export type DecisionRow = {
  id: string; requestId: string; revision: number; level: string | null; state: string | null;
  action: DecisionAction; actor: string | null; comment: string | null; at: Date;
};
export type NewRequest = {
  documentType: string; documentId: string; versionId: string; requesterEmployeeId: string;
  filedBy: string | null; status: RequestStatus; level: string | null;
};

/** The workflow tables, always on an open tenant transaction (RLS picks the tenant). Throws WorkflowConflict on a duplicate request. */
export interface WorkflowRepository {
  definitions(tx: TxHandle, documentType?: string): Promise<DefinitionRow[]>;
  insertDefinition(tx: TxHandle, d: { documentType: string; name: string; draft: Graph }): Promise<string>;
  /** Locks the definition until commit (FOR UPDATE), so a draft save cannot slip between reading and publishing it. */
  lockDefinition(tx: TxHandle, id: string): Promise<{ id: string; documentType: string; draft: Graph | null } | undefined>;
  setDraft(tx: TxHandle, id: string, draft: Graph | null): Promise<boolean>;
  /** number = max + 1; clears the draft. */
  publish(tx: TxHandle, definitionId: string, graph: Graph, by: string | null): Promise<{ versionId: string; number: number }>;
  version(tx: TxHandle, versionId: string): Promise<{ id: string; definitionId: string; number: number; graph: Graph } | undefined>;
  assignments(tx: TxHandle, documentType: string): Promise<{ departmentId: string | null; definitionId: string }[]>;
  /** null definition = remove. */
  assign(tx: TxHandle, documentType: string, departmentId: string | null, definitionId: string | null): Promise<void>;
  /** Idempotent: definition "Default" + version 1 when missing; the tenant-wide assignment only with a Default just created. */
  ensureDefault(tx: TxHandle, documentType: string, graph: Graph, by: string | null): Promise<void>;
  insertRequest(tx: TxHandle, r: NewRequest): Promise<string>;
  lockRequest(tx: TxHandle, documentType: string, documentId: string): Promise<RequestRow | undefined>;
  lockRequestById(tx: TxHandle, id: string): Promise<RequestRow | undefined>;
  requests(tx: TxHandle, q: { documentType?: string; documentIds?: string[]; statuses?: string[] }): Promise<RequestRow[]>;
  /** revision + 1; false = the request was no longer at `fromRevision`. */
  move(tx: TxHandle, id: string, fromRevision: number, to: { status: RequestStatus; level: string | null; returnedFrom?: string | null }): Promise<boolean>;
  insertDecision(tx: TxHandle, d: { requestId: string; revision: number; level: string | null; state: string | null; action: DecisionAction; actor: string | null; comment: string | null }): Promise<void>;
  /** Ordered by time, then id. */
  decisions(tx: TxHandle, requestIds: string[]): Promise<DecisionRow[]>;
  /** Document ids of the type's requests on which `actor` chose a state. */
  decidedBy(tx: TxHandle, documentType: string, actor: string): Promise<string[]>;
}
export const WORKFLOW_REPOSITORY = Symbol('WORKFLOW_REPOSITORY');
