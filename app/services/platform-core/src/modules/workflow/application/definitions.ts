import type { AccessApi, ErpContext, Graph, PeopleDirectory, TxHandle } from '@erp/contracts';
import { apiError } from '../../../shared/errors';
import type { TenantTx } from '../../../shared/tenant-tx';
import { WorkflowConflict } from '../domain/flow';
import { defaultGraph, validateGraph } from '../domain/graph';
import { type Engine, loginOf, mapped, requireTenantAdmin } from './engine';
import type { DefinitionRow, WorkflowRepository } from './workflow.repository';

// The tenant admin's workflow editor: definitions (draft → published versions) and which workflow each
// department uses. All under RLS, so another tenant's definition id is simply not found.
// shortcut: roles and employees a graph names are not checked against the directory, so an unknown id names
// nobody and the request shows as stuck; check them at publish if admins trip on it.

export type DefinitionView = Omit<DefinitionRow, 'latest'> & { latest: { versionId: string; number: number; graph: Graph } | null };
export interface Definitions {
  types(ctx: ErpContext): { code: string; name: string; approvePermission: string }[];
  directory(ctx: ErpContext): Promise<{ employees: { id: string; name: string }[]; departments: { id: string; name: string; parentId: string | null }[]; roles: { id: string; name: string; permissions: string[] }[] }>;
  list(ctx: ErpContext, documentType?: string): Promise<DefinitionView[]>;
  create(ctx: ErpContext, d: { documentType: string; name: string; graph: Graph }): Promise<{ id: string }>;
  saveDraft(ctx: ErpContext, id: string, graph: Graph): Promise<{ id: string }>;
  publish(ctx: ErpContext, id: string): Promise<{ versionId: string; number: number }>;
  assignments(ctx: ErpContext, documentType: string): Promise<{ departmentId: string | null; definitionId: string }[]>;
  /** definitionId null removes the department's (or, with departmentId null, the tenant-wide) assignment. */
  assign(ctx: ErpContext, a: { documentType: string; departmentId: string | null; definitionId: string | null }): Promise<{ departmentId: string | null; definitionId: string }[]>;
}
export const DEFINITIONS = Symbol('DEFINITIONS');

const notFound = () => apiError(404, 'NOT_FOUND', 'workflow not found');

export function definitions(tenantTx: TenantTx, repo: WorkflowRepository, engine: Engine, people: PeopleDirectory, access: AccessApi): Definitions {
  /** Tenant-admin, then a transaction; domain conflicts leave as 409. */
  const run = <T>(ctx: ErpContext, fn: (tx: TxHandle) => Promise<T>) => {
    requireTenantAdmin(ctx);
    return mapped(tenantTx.run(ctx, fn));
  };
  const known = (ctx: ErpContext, documentType: string) => {
    if (!entitledTo(ctx, documentType)) throw apiError(400, 'INVALID_REQUEST', `unknown document type "${documentType}"`);
  };
  const entitledTo = (ctx: ErpContext, documentType: string) => engine.types(ctx).some((t) => t.code === documentType);
  /** A definition of this tenant, of a type it is entitled to; else 404. */
  const find = async (tx: TxHandle, ctx: ErpContext, id: string) => {
    const d = (await repo.definitions(tx)).find((x) => x.id === id);
    if (!d || !entitledTo(ctx, d.documentType)) throw notFound();
    return d;
  };

  return {
    types(ctx) {
      requireTenantAdmin(ctx);
      return engine.types(ctx).map(({ code, name, approvePermission }) => ({ code, name, approvePermission }));
    },

    directory: (ctx) => run(ctx, async (tx) => ({ ...(await people.directory(tx)), roles: await access.roles(tx) })),

    list: (ctx, documentType) => run(ctx, async (tx) => {
      if (documentType) known(ctx, documentType);
      const codes = documentType ? [documentType] : engine.types(ctx).map((t) => t.code);
      // The editor shows the tenant default before anyone has filed a request (submission creates it too).
      for (const code of codes) await repo.ensureDefault(tx, code, defaultGraph(), loginOf(ctx));
      const rows = (await repo.definitions(tx, documentType)).filter((d) => codes.includes(d.documentType));
      return Promise.all(rows.map(async (d) => ({
        ...d, latest: d.latest && { ...d.latest, graph: (await repo.version(tx, d.latest.versionId))!.graph },
      })));
    }),

    create: (ctx, d) => run(ctx, async (tx) => {
      known(ctx, d.documentType);
      return { id: await repo.insertDefinition(tx, { documentType: d.documentType, name: d.name, draft: d.graph }) };
    }),

    saveDraft: (ctx, id, graph) => run(ctx, async (tx) => {
      await find(tx, ctx, id);
      await repo.setDraft(tx, id, graph);
      return { id };
    }),

    publish: (ctx, id) => run(ctx, async (tx) => {
      const d = await repo.lockDefinition(tx, id); // a draft saved meanwhile waits for this commit, not lost
      if (!d || !entitledTo(ctx, d.documentType)) throw notFound();
      if (!d.draft) throw new WorkflowConflict('nothing to publish');
      const errors = validateGraph(d.draft);
      if (errors.length) throw apiError(400, 'INVALID_REQUEST', errors.join('; '));
      return repo.publish(tx, id, d.draft, loginOf(ctx));
    }),

    assignments: (ctx, documentType) => run(ctx, async (tx) => {
      known(ctx, documentType);
      return repo.assignments(tx, documentType);
    }),

    assign: (ctx, a) => run(ctx, async (tx) => {
      known(ctx, a.documentType);
      if (a.definitionId) {
        const d = await find(tx, ctx, a.definitionId);
        if (d.documentType !== a.documentType) throw apiError(400, 'INVALID_REQUEST', 'the workflow is for another document type');
        if (!d.latest) throw new WorkflowConflict('publish the workflow before assigning it');
      }
      await repo.assign(tx, a.documentType, a.departmentId, a.definitionId);
      return repo.assignments(tx, a.documentType);
    }),
  };
}
