import type { Graph, TxHandle } from '@erp/contracts';
import { and, asc, desc, eq, inArray, isNull, max, sql } from 'drizzle-orm';
import { dbOf } from '../../../shared/infrastructure/db';
import type { RequestRow, WorkflowRepository } from '../application/workflow.repository';
import { WorkflowConflict } from '../domain/flow';
import { assignment, decision, definition, request, version } from './schema';

const currentTenant = sql`current_setting('app.tenant_id')::uuid`;
const requestCols = {
  id: request.id, documentType: request.documentType, documentId: request.documentId, versionId: request.versionId,
  requesterEmployeeId: request.requesterEmployeeId, filedBy: request.filedBy, status: request.status, level: request.level,
  returnedFrom: request.returnedFrom, revision: request.revision, createdAt: request.createdAt, updatedAt: request.updatedAt,
};
const conflictOn = (message: string) => (e: { code?: string }): never => { throw e.code === '23505' ? new WorkflowConflict(message) : e; };

export class DrizzleWorkflowRepository implements WorkflowRepository {
  async definitions(tx: TxHandle, documentType?: string) {
    const db = dbOf(tx);
    const defs = await db.select().from(definition).where(documentType ? eq(definition.documentType, documentType) : undefined).orderBy(asc(definition.name));
    const latest = new Map<string, { versionId: string; number: number }>();
    if (defs.length > 0) {
      const vs = await db.select({ id: version.id, definitionId: version.definitionId, number: version.number }).from(version)
        .where(inArray(version.definitionId, defs.map((d) => d.id))).orderBy(asc(version.number));
      for (const v of vs) latest.set(v.definitionId, { versionId: v.id, number: v.number }); // ascending: the last one wins
    }
    return defs.map((d) => ({ id: d.id, documentType: d.documentType, name: d.name, draft: d.draft as Graph | null, latest: latest.get(d.id) ?? null }));
  }

  async insertDefinition(tx: TxHandle, d: { documentType: string; name: string; draft: Graph }) {
    const [r] = await dbOf(tx).insert(definition).values({ tenantId: currentTenant, ...d }).returning({ id: definition.id })
      .catch(conflictOn('a workflow with this name already exists'));
    return r.id;
  }

  async lockDefinition(tx: TxHandle, id: string) {
    const [d] = await dbOf(tx).select({ id: definition.id, documentType: definition.documentType, draft: definition.draft })
      .from(definition).where(eq(definition.id, id)).for('update');
    return d && { ...d, draft: d.draft as Graph | null };
  }

  async setDraft(tx: TxHandle, id: string, draft: Graph | null) {
    const rows = await dbOf(tx).update(definition).set({ draft }).where(eq(definition.id, id)).returning({ id: definition.id });
    return rows.length === 1;
  }

  async publish(tx: TxHandle, definitionId: string, graph: Graph, by: string | null) {
    const db = dbOf(tx);
    const [m] = await db.select({ n: max(version.number) }).from(version).where(eq(version.definitionId, definitionId));
    const number = (m?.n ?? 0) + 1;
    const [r] = await db.insert(version).values({ tenantId: currentTenant, definitionId, number, graph, publishedBy: by }).returning({ id: version.id })
      .catch(conflictOn('the workflow was published meanwhile; reload it'));
    await db.update(definition).set({ draft: null }).where(eq(definition.id, definitionId));
    return { versionId: r.id, number };
  }

  async version(tx: TxHandle, versionId: string) {
    const [v] = await dbOf(tx).select({ id: version.id, definitionId: version.definitionId, number: version.number, graph: version.graph })
      .from(version).where(eq(version.id, versionId));
    return v && { ...v, graph: v.graph as Graph };
  }

  assignments(tx: TxHandle, documentType: string) {
    return dbOf(tx).select({ departmentId: assignment.departmentId, definitionId: assignment.definitionId })
      .from(assignment).where(eq(assignment.documentType, documentType));
  }

  async assign(tx: TxHandle, documentType: string, departmentId: string | null, definitionId: string | null) {
    const db = dbOf(tx);
    if (definitionId === null) {
      await db.delete(assignment).where(and(eq(assignment.documentType, documentType),
        departmentId ? eq(assignment.departmentId, departmentId) : isNull(assignment.departmentId)));
      return;
    }
    await db.insert(assignment).values({ tenantId: currentTenant, documentType, departmentId, definitionId })
      .onConflictDoUpdate({ target: [assignment.tenantId, assignment.documentType, assignment.departmentId], set: { definitionId } });
  }

  async ensureDefault(tx: TxHandle, documentType: string, graph: Graph, by: string | null) {
    const db = dbOf(tx);
    const created = await db.insert(definition).values({ tenantId: currentTenant, documentType, name: 'Default' }).onConflictDoNothing().returning({ id: definition.id });
    const [def] = await db.select({ id: definition.id }).from(definition)
      .where(and(eq(definition.documentType, documentType), eq(definition.name, 'Default')));
    const [has] = await db.select({ id: version.id }).from(version).where(eq(version.definitionId, def.id)).limit(1);
    if (!has) await db.insert(version).values({ tenantId: currentTenant, definitionId: def.id, number: 1, graph, publishedBy: by }).onConflictDoNothing();
    // Only with a Default just created: a tenant-wide assignment the admin removed stays removed.
    if (created.length) await db.insert(assignment).values({ tenantId: currentTenant, documentType, departmentId: null, definitionId: def.id }).onConflictDoNothing();
  }

  async insertRequest(tx: TxHandle, r: Parameters<WorkflowRepository['insertRequest']>[1]) {
    const [row] = await dbOf(tx).insert(request).values({ tenantId: currentTenant, ...r }).returning({ id: request.id })
      .catch(conflictOn('this document already has a workflow request'));
    return row.id;
  }

  async lockRequest(tx: TxHandle, documentType: string, documentId: string): Promise<RequestRow | undefined> {
    const [r] = await dbOf(tx).select(requestCols).from(request)
      .where(and(eq(request.documentType, documentType), eq(request.documentId, documentId))).for('update');
    return r;
  }

  async lockRequestById(tx: TxHandle, id: string): Promise<RequestRow | undefined> {
    const [r] = await dbOf(tx).select(requestCols).from(request).where(eq(request.id, id)).for('update');
    return r;
  }

  requests(tx: TxHandle, q: { documentType?: string; documentIds?: string[]; statuses?: string[] }): Promise<RequestRow[]> {
    if (q.documentIds?.length === 0 || q.statuses?.length === 0) return Promise.resolve([]);
    return dbOf(tx).select(requestCols).from(request).where(and(
      q.documentType ? eq(request.documentType, q.documentType) : undefined,
      q.documentIds ? inArray(request.documentId, q.documentIds) : undefined,
      q.statuses ? inArray(request.status, q.statuses as RequestRow['status'][]) : undefined,
    )).orderBy(desc(request.createdAt), asc(request.id));
  }

  async move(tx: TxHandle, id: string, fromRevision: number, to: { status: RequestRow['status']; level: string | null; returnedFrom?: string | null }) {
    const rows = await dbOf(tx).update(request).set({
      status: to.status, level: to.level,
      ...(to.returnedFrom !== undefined && { returnedFrom: to.returnedFrom }),
      revision: sql`${request.revision} + 1`, updatedAt: sql`now()`,
    }).where(and(eq(request.id, id), eq(request.revision, fromRevision))).returning({ id: request.id });
    return rows.length === 1;
  }

  async insertDecision(tx: TxHandle, d: Parameters<WorkflowRepository['insertDecision']>[1]) {
    // clock_timestamp, not the column default now(): several decisions in one transaction keep their order.
    await dbOf(tx).insert(decision).values({ tenantId: currentTenant, ...d, at: sql`clock_timestamp()` });
  }

  decisions(tx: TxHandle, requestIds: string[]) {
    if (requestIds.length === 0) return Promise.resolve([]);
    return dbOf(tx).select({
      id: decision.id, requestId: decision.requestId, revision: decision.revision, level: decision.level, state: decision.state,
      action: decision.action, actor: decision.actor, comment: decision.comment, at: decision.at,
    }).from(decision).where(inArray(decision.requestId, requestIds)).orderBy(asc(decision.at), asc(decision.id));
  }

  async decidedBy(tx: TxHandle, documentType: string, actor: string) {
    const rows = await dbOf(tx).selectDistinct({ documentId: request.documentId }).from(request)
      .innerJoin(decision, eq(decision.requestId, request.id))
      .where(and(eq(request.documentType, documentType), eq(decision.actor, actor), eq(decision.action, 'choose')));
    return rows.map((r) => r.documentId);
  }
}
