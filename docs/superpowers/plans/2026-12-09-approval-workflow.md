# Approval Workflow Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A generic, tenant-configurable multi-level approval engine in platform-core, with leave as its first document type, a workflow editor, a "My approvals" inbox, and stuck-request recovery.

**Architecture:** A new `workflow` module (domain / application / infrastructure / presentation, like `hr`) owns schema `workflow`. Modules register a document type with `WORKFLOW_API` (in `@erp/contracts`) and are called back **inside the same tenant transaction** when a request becomes final, is returned or withdrawn. Approvers are resolved **live** from facts read through `PeopleDirectory` (HR) and `AccessApi` (access) — workflow never imports another module folder (`no-cross-module` in `.dependency-cruiser.cjs`).

**Tech Stack:** NestJS 10, drizzle-orm 0.36, Postgres (RLS), zod 3, vitest 1.6, Angular + PrimeNG (main portal).

**Spec:** `docs/superpowers/specs/2026-12-09-approval-workflow-design.md` — read it first; this plan argues from it.

## Global Constraints

- Every tenant table: `tenant_id` NOT NULL, `UNIQUE (tenant_id, id)`, composite FKs `(tenant_id, x_id)`, index led by `tenant_id`, `ENABLE` + `FORCE ROW LEVEL SECURITY`, policy `tenant_isolation` copied from `migrations/hr/0002_leave.sql`. `erp_app` gets DML only.
- Schema changes only through `app/migrations/workflow/*.sql`; the migrator needs the schema to exist first (`scripts/migrate.mjs` creates `<schema>.schema_migrations`).
- Nobody decides their own request. Only a current approver of the current level chooses a state; the engine follows that state's line. Admin recovery actions are the only exception, and only on a stuck request.
- A request keeps the version it was submitted on until it ends, resubmission included.
- Default workflow = **one level, like today**: sources direct manager + department manager + approve-permission holders; states `approved` → final approved, `refused` → final refused, `correct` → requester.
- Configuring workflows and admin recovery: `ctx.tenant.admin` only (403 `PERMISSION_DENIED` "requires tenant-admin", as `access/application/roles.ts:24`).
- Errors: 404 not readable, 403 readable-but-not-allowed, 409 `HrConflict`-style "the request changed meanwhile; reload it", 400 via `parse()`.
- Domain files are pure (no imports outside `domain/` except type-only from `@erp/contracts`).
- Commands run from `app/`: tests `npx vitest run <path>`, types `npx tsc --noEmit -p services/platform-core`, boundaries `npx depcruise services packages --config .dependency-cruiser.cjs`. Portal from `app/portals`: `npx ng build main`.

## Deviations from the spec (decided while planning — tell the owner)

- **Document types are registered in code, not in the manifest.** `WorkflowApi.register()` at module construction; the editor lists the registered types whose `feature` is in `ctx.tenant.features`. Same effect, no catalog-sync change. Upgrade to the manifest when a module outside platform-core needs one.
- **Skip** (setting "requester is the only approver → skip") follows the line of the level's **first** state. The editor labels the first state "pass state".
- The **version graph is one validated jsonb** (`Graph` below); level/state keys are stable strings, so history rows name them.

## Review Focus

1. **Org changes mid-flight** — manager leaves, role revoked, department manager cleared while a request waits: it must show as stuck to the admin, never vanish or become decidable by nobody silently. → Task 8 e2e `stuck request is listed and recovered`.
2. **A requester who is also an approver at a later level** (HR Manager files their own leave; level 2 = role HR Manager) — removed from that level; if nobody remains, the self-only setting applies. → Task 3 test `removes the requester at every level`.
3. **Double click / two approvers at once** — exactly one decision lands; the second gets 409. → Task 7 e2e `concurrent decisions: one wins`.
4. **An employee without a login** (requester or approver `user_id` NULL) — as requester, the filer acts for them; as approver, they are not eligible (cannot sign in). → Task 3 test `approvers without a login are not eligible`.
5. **Admin edits a workflow while requests are in flight** — in-flight requests keep their version; new ones take the new one. → Task 8 e2e `version pinning`.

---

## File Structure

```
app/dev/initdb/01-roles.sql                      modify: schema workflow + grants
gitops/data/erp-postgres.yaml                    modify: same lines in postInitSQL
app/migrations/workflow/0001_workflow.sql        create: tables, RLS
app/migrations/workflow/0002_leave_backfill.sql  create: existing leave → requests on the default workflow
app/packages/contracts/src/modules/workflow.ts   create: WorkflowApi, WorkflowSubject, Graph types, WORKFLOW_API
app/packages/contracts/src/modules/people.ts     modify: PeopleDirectory gains requester facts + directory
app/packages/contracts/src/modules/access.ts     modify: AccessApi gains permissionHolders + roles
app/packages/contracts/src/modules/index.ts      modify: export workflow
app/services/platform-core/src/modules/workflow/
  domain/graph.ts (+ .test)        validateGraph, defaultGraph
  domain/approvers.ts (+ .test)    eligible, levelApprovers
  domain/flow.ts (+ .test)         choose, enter, mayWithdraw
  application/workflow.repository.ts   repository port
  application/engine.ts            WorkflowApi + decide/inbox/admin recovery (runtime)
  application/definitions.ts       editor use cases (definitions, drafts, publish, assignments)
  infrastructure/schema.ts, workflow.repository.drizzle.ts (+ .test)
  presentation/workflow.controller.ts, definitions.controller.ts
  workflow.module.ts
app/services/platform-core/src/app.module.ts     modify: import WorkflowModule
app/services/platform-core/src/modules/hr/...    modify: leave on the engine, people directory facts
app/services/platform-core/src/modules/access/...modify: accessApi.permissionHolders / roles
app/services/platform-core/src/workflow/workflow.e2e.test.ts   create
app/services/platform-core/src/hr/leave.e2e.test.ts            modify
app/portals/projects/main/src/pages/workflow/    create: api, models, routes, inbox, editor
app/portals/projects/main/src/pages/hr/leave/... modify: status, actions, history, resubmit
app/portals/projects/main/src/module-menu.ts     modify: Approvals + Admin → Workflows
docs/CURRENT_STATE.md                            modify
```

---

### Task 1: Schema `workflow` and its tables

**Files:**
- Modify: `app/dev/initdb/01-roles.sql`, `gitops/data/erp-postgres.yaml` (add, next to the `hr` lines: `CREATE SCHEMA IF NOT EXISTS workflow AUTHORIZATION erp_migrator;`, `GRANT USAGE ON SCHEMA workflow TO erp_app;`, the two `ALTER DEFAULT PRIVILEGES … IN SCHEMA workflow …` lines)
- Create: `app/migrations/workflow/0001_workflow.sql`
- Create: `app/services/platform-core/src/modules/workflow/infrastructure/schema.ts`
- Test: `app/services/platform-core/src/modules/workflow/infrastructure/workflow.repository.drizzle.test.ts` (first test only)

**Interfaces:**
- Produces tables (all tenant-scoped per Global Constraints):
  - `workflow.definition (id, tenant_id, document_type text, name text, draft jsonb NULL, created_at)` — `UNIQUE (tenant_id, document_type, name)`
  - `workflow.version (id, tenant_id, definition_id, number int, graph jsonb NOT NULL, published_at, published_by uuid)` — `UNIQUE (tenant_id, definition_id, number)`, FK to definition
  - `workflow.assignment (id, tenant_id, document_type text, department_id uuid NULL, definition_id)` — `UNIQUE NULLS NOT DISTINCT (tenant_id, document_type, department_id)`; no FK to `hr.department` (cross-module); a dangling department is ignored by resolution
  - `workflow.request (id, tenant_id, document_type, document_id uuid, version_id, requester_employee_id uuid, filed_by uuid NULL, status text CHECK IN ('in_progress','returned','approved','refused','withdrawn'), level text NULL, returned_from text NULL, revision int NOT NULL DEFAULT 0, created_at, updated_at)` — `UNIQUE (tenant_id, document_type, document_id)`; `CHECK ((status = 'in_progress') = (level IS NOT NULL))`
  - `workflow.decision (id, tenant_id, request_id, revision int, level text NULL, state text NULL, action text CHECK IN ('submit','resubmit','choose','withdraw','admin_return','admin_move','admin_cancel'), actor uuid NULL, comment text NULL, at timestamptz DEFAULT now())` — index `(tenant_id, request_id, at)`
- drizzle tables `definition, version, assignment, request, decision` exported from `schema.ts` with `pgSchema('workflow')`.

- [ ] **Step 1:** On the existing dev database, create the schema once as superuser (initdb only runs on a fresh volume): `docker exec dev-postgres-1 psql -U postgres -d erp -c "CREATE SCHEMA IF NOT EXISTS workflow AUTHORIZATION erp_migrator; GRANT USAGE ON SCHEMA workflow TO erp_app; ALTER DEFAULT PRIVILEGES FOR ROLE erp_migrator IN SCHEMA workflow GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO erp_app; ALTER DEFAULT PRIVILEGES FOR ROLE erp_migrator IN SCHEMA workflow GRANT USAGE, SELECT ON SEQUENCES TO erp_app;"` and edit initdb + gitops with the same lines.
- [ ] **Step 2: Write the failing test** `every workflow table forces RLS and erp_app cannot bypass it`:
```ts
const { rows } = await db.query(`SELECT c.relname, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'workflow' AND c.relkind = 'r' AND c.relname <> 'schema_migrations' ORDER BY 1`);
expect(rows).toEqual(['assignment', 'decision', 'definition', 'request', 'version'].map((relname) => ({ relname, relforcerowsecurity: true })));
```
plus: as erp_app with `app.tenant_id` = A, a definition inserted for B is refused (`WITH CHECK`), and one inserted for A is invisible under B. Follow the connection setup of `modules/hr/infrastructure/leave.repository.drizzle.test.ts`.
- [ ] **Step 3:** Run `npx vitest run services/platform-core/src/modules/workflow/infrastructure` → FAIL (no tables).
- [ ] **Step 4:** Write `0001_workflow.sql` and `schema.ts`; run `npm run migrate` → `workflow/0001_workflow.sql applied`.
- [ ] **Step 5:** Run the test → PASS.
- [ ] **Step 6: Commit** `feat(workflow): schema and tables for the approval engine`.

---

### Task 2: Graph model and publish validation (domain)

**Files:**
- Create: `app/packages/contracts/src/modules/workflow.ts` (types only in this task), export from `modules/index.ts`
- Create: `app/services/platform-core/src/modules/workflow/domain/graph.ts`, `graph.test.ts`

**Interfaces:**
- Produces (in contracts, so the portal and modules share them):
```ts
export type Source =
  | { kind: 'direct_manager' } | { kind: 'department_manager' } | { kind: 'approve_permission' }
  | { kind: 'roles'; roleIds: string[] } | { kind: 'employees'; employeeIds: string[] };
export type Destination = { kind: 'level'; level: string } | { kind: 'requester' } | { kind: 'approved' } | { kind: 'refused' };
export interface WorkflowState { key: string; name: string; fires: 'any' | 'all'; comment: 'required' | 'optional'; to: Destination }
export interface WorkflowLevel { key: string; name: string; sources: Source[]; states: WorkflowState[] }
export interface WorkflowSettings {
  selfOnly: 'escalate' | 'skip' | 'block';
  fallback: Source[] | null;            // null = block
  resubmit: 'first' | 'sender';
  withdraw: 'before_first_decision' | 'until_final' | 'never';
}
export interface Graph { levels: WorkflowLevel[]; settings: WorkflowSettings } // levels[0] is the entry level
```
- `validateGraph(g: Graph): string[]` — messages, empty = valid. `defaultGraph(): Graph` — the Global Constraints default: one level key `l1` named "Approval", states `approved`/"Approved" (any, optional → approved), `refused`/"Refused" (any, required → refused), `correct`/"To correct" (any, required → requester); settings `{ selfOnly: 'escalate', fallback: null, resubmit: 'first', withdraw: 'until_final' }`.

- [ ] **Step 1: Write failing tests** in `graph.test.ts`:
  - `defaultGraph is valid` → `expect(validateGraph(defaultGraph())).toEqual([])`
  - `refuses: no level` → contains `'a workflow needs at least one level'`
  - `refuses: level without source` → `'level "L2" needs at least one approver source'`
  - `refuses: level without state` → `'level "L2" needs at least one state'`
  - `refuses: line to an unknown level` → `'state "Approved" of "L1" goes to an unknown level'`
  - `refuses: unreachable level` (L3 not targeted by any line and not entry) → `'level "L3" cannot be reached'`; a level reached only from `resubmit: 'sender'` is still unreachable unless some line reaches it
  - `refuses: a level from which no final is reachable` (L1 ⇄ L2 only) → `'level "L1" never reaches a final decision'`
  - `refuses: two "all" states on one level` → `'level "L1" has more than one "all" state'`
  - `refuses: duplicate level or state keys`, `empty names`, `roles/employees source with an empty list`
  - `allows a correction loop with an exit` (L1 → L2, L2.correct → requester, L2.approved → approved) → `[]`
- [ ] **Step 2:** Run `npx vitest run services/platform-core/src/modules/workflow/domain/graph.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Reachability: BFS from `levels[0]` over `to.kind === 'level'`; `requester` counts as an edge back to `levels[0]` (resubmit 'first' is the guaranteed path). Final reachability: reverse BFS from levels with a state going to `approved`/`refused`.
- [ ] **Step 4:** Run → PASS. **Step 5: Commit** `feat(workflow): graph model and publish validation`.

---

### Task 3: Who approves a level (domain)

**Files:**
- Create: `modules/workflow/domain/approvers.ts`, `approvers.test.ts`

**Interfaces:**
- Consumes: `Source`, `WorkflowSettings` from Task 2.
- Produces:
```ts
export interface Facts {
  requester: { employeeId: string; userId: string | null; managerUserId: string | null };
  /** The requester's department first, then each ancestor to the root. */
  chain: { departmentId: string; managerEmployeeId: string | null; managerUserId: string | null }[];
  /** Holders of the document type's approve permission, widest scope; departmentId from their employee record (null: none). */
  permissionHolders: { userId: string; scope: 'self' | 'department' | 'tenant'; departmentId: string | null }[];
  roleMembers: { userId: string; roleId: string }[];
  employeeUsers: Record<string, string | null>; // employeeId → userId
}
/** The users the sources name, requester included; no scope or self checks yet. */
export function named(sources: Source[], f: Facts): Set<string>;
export type LevelApprovers = { users: string[]; via: 'sources' | 'escalated' | 'fallback' } | { users: []; why: 'self_only_block' | 'self_only_skip' | 'nobody' };
/** The level's approvers after removing the requester and applying selfOnly / fallback. */
export function levelApprovers(sources: Source[], settings: WorkflowSettings, f: Facts): LevelApprovers;
```
Rules (from the spec's "Calls made"): `department_manager` = manager of the first chain entry that has one; if that manager is the requester, the next entry up with a manager. `approve_permission` = holders whose scope covers the requester (`tenant`: always; `department`: holder's `departmentId` is in `chain`; `self`: never — a self scope only covers oneself). `roles` = role members who are also covering approve-permission holders. `employees` = their user ids. Users with no login are never named. **Escalate** = `requester.managerUserId`, else the department-manager rule one level above the requester's own department; none → `self_only_block`.

- [ ] **Step 1: Write failing tests** — one `it` each, with small `Facts` literals:
  - `direct manager and department manager are combined`
  - `department manager is the nearest one up the tree`
  - `requester who manages their department gets the parent department's manager`
  - `removes the requester at every level` (requester holds approve permission with tenant scope; level sources `approve_permission` → requester not in users)
  - `department scope covers the subtree only` (holder in Production does not cover Engineering)
  - `a role member without a covering approve permission is not eligible`
  - `approvers without a login are not eligible` (named employee with `employeeUsers[id] = null`)
  - `self only + escalate → the requester's direct manager, via 'escalated'`
  - `self only + escalate with no manager anywhere → why 'self_only_block'`
  - `self only + skip → why 'self_only_skip'`
  - `nobody + fallback → fallback users, via 'fallback'`; `nobody + fallback empty → why 'nobody'`; `nobody + null fallback → why 'nobody'`
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(workflow): resolve the approvers of a level`.

---

### Task 4: Moving a request (domain)

**Files:**
- Create: `modules/workflow/domain/flow.ts`, `flow.test.ts`

**Interfaces:**
- Consumes: Tasks 2–3 types.
- Produces:
```ts
export class WorkflowConflict extends Error {}   // → 409
export class WorkflowDenied extends Error {}     // → 403
/** An approver's choice. `prior` = earlier choices at this level and revision. Throws WorkflowDenied (not an approver, already chose, comment missing) or WorkflowConflict (unknown state). */
export function choose(level: WorkflowLevel, stateKey: string, actor: string, comment: string | null, approvers: string[], prior: { actor: string; state: string }[]): { fired: false } | { fired: true; to: Destination };
/** Where a request lands when sent to `to`; `approvers(levelKey)` resolves live. Skip follows the level's first state's line; a skip loop or a blocked level throws WorkflowConflict naming the level and the reason. */
export function enter(g: Graph, to: Destination, approvers: (levelKey: string) => LevelApprovers): { kind: 'level'; level: string } | { kind: 'requester' } | { kind: 'approved' } | { kind: 'refused' };
export function mayWithdraw(setting: WorkflowSettings['withdraw'], status: string, anyChoice: boolean): boolean;
```
Block messages, exact copy: `level "<name>" has no approver for this request` (`nobody`), `level "<name>": the requester is its only approver` (`self_only_block`).

- [ ] **Step 1: Write failing tests:**
  - `any state fires on the first choice`; `all state waits for every current approver` (2 approvers: first choice → `{fired:false}`, second → fired)
  - `an any state fires over a half-done all state`
  - `a second choice by the same approver is refused` → throws `WorkflowDenied` with `'you already chose at this level'`
  - `comment required` → `WorkflowDenied` `'a comment is required for "Refused"'`
  - `a non-approver is refused` → `WorkflowDenied`
  - `enter: a level with approvers lands there`; `enter: skip follows the first state`; `enter: skip chain ending in approved returns approved`; `enter: skip loop is refused`; `enter: blocked level throws the exact message`
  - `mayWithdraw` table: before_first_decision×(in_progress, anyChoice false)=true, (in_progress, true)=false; until_final×returned=true; until_final×approved=false; never×in_progress=false
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(workflow): choose, enter and withdraw rules`.

---

### Task 5: Facts from HR and access (ports)

**Files:**
- Modify: `packages/contracts/src/modules/people.ts`, `packages/contracts/src/modules/access.ts`
- Modify: `modules/hr/application/hr.ts` (`peopleDirectory`), `modules/hr/application/hr.repository.ts`, `modules/hr/infrastructure/hr.repository.drizzle.ts` (+ its test)
- Modify: `modules/access/application/*` where `accessApi` is built, its repository port and drizzle impl (+ test)

**Interfaces:**
- Produces on `PeopleDirectory` (all on the caller's open tx; RLS picks the tenant):
```ts
requester(employeeId: string, tx: TxHandle): Promise<{ employeeId: string; userId: string | null; status: 'active' | 'left'; managerUserId: string | null;
  chain: { departmentId: string; managerEmployeeId: string | null; managerUserId: string | null }[] } | null>;
usersOf(employeeIds: string[], tx: TxHandle): Promise<Record<string, string | null>>;
departmentsOf(userIds: string[], tx: TxHandle): Promise<Record<string, string | null>>; // active employee's department per login
directory(tx: TxHandle): Promise<{ employees: { id: string; name: string }[]; departments: { id: string; name: string; parentId: string | null }[] }>;
```
  Manager user ids are null when that manager has `status = 'left'` or no login.
- Produces on `AccessApi`:
```ts
permissionHolders(permission: string, tx: TxHandle): Promise<{ userId: string; scope: Scope }[]>; // widest scope per user, via role_permission ⋈ user_role
roles(tx: TxHandle): Promise<{ id: string; name: string }[]>;
```
- [ ] **Step 1: Write failing repository tests** (in the existing drizzle test files): `requester returns the chain root-ward with managers' logins`, `a manager who left yields managerUserId null`, `permissionHolders keeps the widest scope`, `roles lists roles without holders too`.
- [ ] **Step 2:** Run both test files → FAIL. **Step 3:** Implement (recursive CTE up `hr.department.parent_id` for `chain`, joined to `hr.department_manager` and `hr.employee`). **Step 4:** Run → PASS; `npx tsc --noEmit -p services/platform-core` clean.
- [ ] **Step 5: Commit** `feat(hr,access): facts the approval engine reads`.

---

### Task 6: Workflow repository

**Files:**
- Create: `modules/workflow/application/workflow.repository.ts`, `modules/workflow/infrastructure/workflow.repository.drizzle.ts`
- Test: `workflow.repository.drizzle.test.ts` (extend Task 1's file)

**Interfaces:**
- Produces `WorkflowRepository` (token `WORKFLOW_REPOSITORY`), every method on an open tenant tx:
```ts
definitions(tx, documentType?: string): Promise<DefinitionRow[]>;          // { id, documentType, name, draft: Graph | null, latest: { versionId, number } | null }
insertDefinition(tx, d: { documentType: string; name: string; draft: Graph }): Promise<string>;
setDraft(tx, id: string, draft: Graph | null): Promise<boolean>;
publish(tx, definitionId: string, graph: Graph, by: string): Promise<{ versionId: string; number: number }>; // number = max + 1, clears draft
version(tx, versionId: string): Promise<{ id: string; definitionId: string; number: number; graph: Graph } | undefined>;
assignments(tx, documentType: string): Promise<{ departmentId: string | null; definitionId: string }[]>;
assign(tx, documentType: string, departmentId: string | null, definitionId: string | null): Promise<void>; // null definition = remove
ensureDefault(tx, documentType: string, graph: Graph, by: string | null): Promise<void>; // definition "Default" + v1 + tenant-wide assignment; ON CONFLICT DO NOTHING
insertRequest(tx, r: { documentType; documentId; versionId; requesterEmployeeId; filedBy: string | null; status; level: string | null }): Promise<string>;
lockRequest(tx, documentType: string, documentId: string): Promise<RequestRow | undefined>;  // FOR UPDATE
lockRequestById(tx, id: string): Promise<RequestRow | undefined>;                             // FOR UPDATE
requests(tx, q: { documentType?: string; documentIds?: string[]; statuses?: string[] }): Promise<RequestRow[]>;
move(tx, id: string, fromRevision: number, to: { status; level: string | null; returnedFrom?: string | null }): Promise<boolean>; // revision + 1; false = changed meanwhile
insertDecision(tx, d: { requestId; revision; level: string | null; state: string | null; action; actor: string | null; comment: string | null }): Promise<void>;
decisions(tx, requestIds: string[]): Promise<DecisionRow[]>;    // ordered by at
```
`RequestRow = { id, documentType, documentId, versionId, requesterEmployeeId, filedBy, status, level, returnedFrom, revision, createdAt, updatedAt }`.
- [ ] **Step 1: Write failing tests:** `publish numbers versions 1, 2 and clears the draft`, `ensureDefault twice leaves one definition and one assignment`, `move with a stale revision returns false`, `one request per document` (second insert throws a conflict mapped to `WorkflowConflict`).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement with drizzle, mapping unique violations like `hr.repository.drizzle.ts` does. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(workflow): repository`.

---

### Task 7: Engine runtime + leave on the engine

**Files:**
- Modify: `packages/contracts/src/modules/workflow.ts` (add the runtime API below)
- Create: `modules/workflow/application/engine.ts`, `modules/workflow/presentation/workflow.controller.ts`, `modules/workflow/workflow.module.ts`
- Modify: `app.module.ts` (import `WorkflowModule` **before** `HrModule`), `modules/hr/hr.module.ts` (inject `WORKFLOW_API` into `leave`)
- Modify: `modules/hr/application/leave.ts`, `leave.repository.ts`, `infrastructure/leave.repository.drizzle.ts`, `presentation/leave.controller.ts`, `domain/leave.ts`
- Test: `services/platform-core/src/hr/leave.e2e.test.ts` (rewrite the approve flow), create `services/platform-core/src/workflow/workflow.e2e.test.ts`

**Interfaces:**
- Produces in contracts:
```ts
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
  history: { at: string; action: string; level: string | null; state: string | null; actor: string | null; comment: string | null }[];
}
export interface WorkflowApi {
  register(type: DocumentType): void;
  /** Throws a 409 AppError naming the blocked level; the caller's transaction then rolls back. */
  submit(tx: TxHandle, ctx: ErpContext, type: string, documentId: string, requesterEmployeeId: string): Promise<void>;
  resubmit(tx: TxHandle, ctx: ErpContext, type: string, documentId: string): Promise<void>;
  withdraw(tx: TxHandle, ctx: ErpContext, type: string, documentId: string): Promise<void>;
  status(tx: TxHandle, ctx: ErpContext, type: string, documentIds: string[]): Promise<Record<string, WorkflowStatus>>;
  /** Documents the caller sees as a current approver or past decider (the module adds its own read rules). */
  visibleTo(tx: TxHandle, ctx: ErpContext, type: string): Promise<string[]>;
}
export const WORKFLOW_API = Symbol('WORKFLOW_API');
```
- Engine (in `engine.ts`, provider for `WORKFLOW_API` plus `ENGINE` with): `decide(ctx, requestId, d: { revision: number; state: string; comment: string | null }): Promise<WorkflowStatus>` and `inbox(ctx): Promise<{ requestId; documentType; documentId; title; route; level: string; since: string }[]>`.
  - `submit`: `ensureDefault(defaultGraph())`; workflow = assignment of the requester's department, else nearest ancestor's (via `requester().chain`), else tenant-wide; pin its latest version; `enter(levels[0])`; insert request + `submit` decision. `filedBy = ctx.subject.userId` when it is a UUID.
  - `decide`: lock by id; `revision` mismatch or status ≠ in_progress → 409 "the request changed meanwhile; reload it"; resolve `levelApprovers` live; `choose`; insert `choose` decision; if fired, `enter` the destination and `move`; call `onReturned` / `onFinal` in the same tx.
  - Requester actions (edit/resubmit/withdraw) allowed to the requester's login or `filedBy`.
  - `status.stuck` = in_progress and `levelApprovers` returns no users.
  - `visibleTo` and `inbox`: in-progress requests of the type(s) whose current approvers include the caller, plus requests the caller decided. `// shortcut: resolves every in-progress request per call; add an approver index when a tenant has thousands in flight.`
- HTTP (`@Controller('workflow')`, no feature guard; the engine checks visibility): `GET /workflow/inbox`, `POST /workflow/requests/:id/decide` body `{ revision: int, state: string(1..64), comment: string(≤2000)|null }`.
- Leave changes:
  - `leave()` factory gains a 4th parameter `workflow: WorkflowApi` and calls `workflow.register({ code: 'hr.leave', name: 'Leave request', feature: 'hr.leave', approvePermission: 'hr.leave.approve', subject })`. Subject: `onFinal` → `repo.setStatus(id, 'pending', outcome === 'approved' ? 'approved' : 'rejected', { by, note: comment })`; `onWithdrawn` → `setStatus(id, 'pending', 'cancelled')`; `onReturned` → no-op; `summaries` → `"<Employee name> · <type> · <start>–<end>"`, route `/hr/leave`.
  - `request()` calls `workflow.submit` after `insertRequest`.
  - `LeaveView = LeaveRequest & { canCancel: boolean; workflow: WorkflowStatus | null }` — `canDecide` removed; `workflow` is null only for requests without a workflow row (none after Task 9's backfill).
  - `requests()` reads `repo.requests(tx, ctx, self, undefined, await workflow.visibleTo(tx, ctx, 'hr.leave'))` — new last parameter `alsoIds: string[]` OR-ed into the read filter.
  - New `resubmit(ctx, id, r: { leaveTypeId; startDate; endDate; reason })`: only when `workflow.status(...).canEdit`; re-runs period, overlap (excluding this request) and balance checks (excluding its own pending days); `repo.updateRequest(...)`; `workflow.resubmit`. Route `POST /hr/leave/requests/:id/resubmit` with the `NewRequest` shape minus `employeeId`.
  - `cancel()`: pending → `workflow.withdraw` (403 when `canWithdraw` false); approved and not started → existing leave transition.
  - Delete `decide`, routes `requests/:id/approve` and `requests/:id/reject`, and `decidable`/`mayDecide`.
- [ ] **Step 1: Write the failing e2e tests** in `workflow.e2e.test.ts` (copy the `user()`/`newTenant()` helpers from `leave.e2e.test.ts`):
  - `default workflow: the manager approves; balance moves to taken in the same commit` — Ada files → `workflow.status === 'in_progress'`, `level.key === 'l1'`; Boss's `GET /workflow/inbox` lists it; Boss decides `{ revision: 0, state: 'approved', comment: null }` → 200; leave `status: 'approved'`, `decidedBy: bossLogin`; balance `taken: 3, pending: 0`.
  - `the requester cannot decide their own request` → 403 even with tenant-scope `hr.leave.approve`.
  - `refuse needs a comment` → 403 with `'a comment is required for "Refused"'`.
  - `correct sends it back; the requester edits and resubmits; it restarts at level 1` — status `returned`, `canEdit: true`; resubmit with new dates → `in_progress`, `l1`; history has `submit, choose, resubmit`.
  - `concurrent decisions: one wins` — two approvers `Promise.all` decide on revision 0 → statuses sorted `[200, 409]`.
  - `submission is blocked when level 1 has nobody` — Ada with no manager, no department manager, no approve holder → 409 `'level "Approval" has no approver for this request'` and no leave row is left (`GET /hr/leave/requests` empty).
  - `self only escalates` — the department manager (no direct manager) files; their parent department's manager sees it in the inbox.
  - `withdraw until final` — Ada cancels a pending request → `cancelled`; history ends with `withdraw`.
  - In `leave.e2e.test.ts`: replace the `/approve` calls with `/workflow/requests/:id/decide`, the expected key list (`canDecide` → `workflow`), and assert `POST /hr/leave/requests/:id/approve` is 404.
- [ ] **Step 2:** Run `npx vitest run services/platform-core/src/workflow services/platform-core/src/hr/leave.e2e.test.ts` → FAIL.
- [ ] **Step 3:** Implement engine, controller, module (`@Global()`, provides `WORKFLOW_API`, `WORKFLOW_REPOSITORY`, `ENGINE`; maps `WorkflowConflict` → 409 `CONFLICT`, `WorkflowDenied` → 403 `PERMISSION_DENIED` via `apiError`), then the leave changes.
- [ ] **Step 4:** Run → PASS; run the full `npx vitest run services/platform-core` → PASS; `npx tsc --noEmit -p services/platform-core` and `npx depcruise …` clean.
- [ ] **Step 5: Commit** `feat(workflow): engine runtime; leave requests go through it`.

---

### Task 8: Editor API, assignments, stuck requests

**Files:**
- Create: `modules/workflow/application/definitions.ts`, `modules/workflow/presentation/definitions.controller.ts`
- Modify: `engine.ts` (admin recovery), `workflow.module.ts`
- Test: `services/platform-core/src/workflow/workflow.e2e.test.ts`

**Interfaces:**
- All routes tenant-admin only (`ctx.tenant.admin`), under `@Controller('workflow/admin')`:
  - `GET types` → registered types whose `feature` ∈ `ctx.tenant.features`: `{ code, name }[]`
  - `GET directory` → `{ employees, departments, roles }` (Task 5 ports)
  - `GET definitions?type=` → `DefinitionRow[]` with each latest version's `graph`
  - `POST definitions` `{ documentType, name, graph }` → 201 `{ id }` (draft = graph)
  - `PUT definitions/:id/draft` `{ graph }`; `POST definitions/:id/publish` → 200 `{ versionId, number }` or 400 `INVALID_REQUEST` with `validateGraph` messages joined by `'; '`
  - `GET assignments?type=` / `PUT assignments` `{ documentType, departmentId: uuid|null, definitionId: uuid|null }` (definition must have a published version → 409 otherwise)
  - `GET requests?stuck=true` → in-progress requests with `stuck`, title (via `summaries`), level name
  - `POST requests/:id/return` `{ comment }` · `POST requests/:id/move` `{ level, comment }` · `POST requests/:id/cancel` `{ comment }` — only when `stuck` (409 `'only a stuck request can be recovered'`); comment required (400); `move` target must have approvers (409); decisions `admin_return` / `admin_move` / `admin_cancel`; cancel calls `onWithdrawn`.
- Graph body validated with a zod schema mirroring `Graph` (keys `^[a-z0-9_]{1,32}$`, names 1–100 chars, ≤ 20 levels, ≤ 10 states per level).
- [ ] **Step 1: Write the failing e2e tests:**
  - `non-admins get 403 on every admin route`
  - `publish refuses an invalid graph with its messages` (unreachable level) → 400 containing `'cannot be reached'`
  - `two levels with a correction loop` — admin publishes L1 (direct manager) → L2 (roles: HR Manager role id) with L2 `correct` → requester; assigns to Engineering; Ada (Engineering) files; Boss approves → L2; HR refuses with `correct` + comment "change the period" → `returned`; Ada resubmits → L1 → Boss → L2 → HR approves → leave `approved`; history actions `submit, choose, choose, choose, resubmit, choose, choose`.
  - `a sub-department inherits its parent's assignment; its own overrides it`
  - `version pinning` — request in flight on v1; admin publishes v2 with an extra level; the in-flight request finishes on v1 (approved after one decision); a new request goes through v2's two levels.
  - `stuck request is listed and recovered` — Boss is the only approver; Boss's employee set to `left`; `GET workflow/admin/requests?stuck=true` lists it; admin `move` to a level with nobody → 409; admin `return` with comment → `returned`, history `admin_return`; a non-stuck request → 409 on `cancel`.
  - `fallback applies live` — workflow with `fallback: [{ kind: 'employees', employeeIds: [hrLead] }]`; Boss leaves; HR lead's inbox now lists the request; not stuck.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run the whole suite → PASS; tsc and depcruise clean.
- [ ] **Step 5: Commit** `feat(workflow): editor API, unit assignments, stuck-request recovery`.

---

### Task 9: Backfill existing leave

**Files:**
- Create: `app/migrations/workflow/0002_leave_backfill.sql`
- Test: `modules/workflow/domain/graph.test.ts` (one test), manual run on the dev DB

**Interfaces:**
- For every tenant with at least one `hr.leave_request`: definition "Default" for `hr.leave` + version 1 with the `defaultGraph()` jsonb literal + tenant-wide assignment (skip tenants that already have them). For each leave request without a `workflow.request`: insert one — `pending` → `in_progress` at `l1`, `approved` → `approved`, `rejected` → `refused`, `cancelled` → `withdrawn`; `requester_employee_id` = `employee_id`; a `submit` decision at `created_at`, and for decided ones a `choose` decision (`approved`/`refused`, actor `decided_by`, comment `decision_note`, at `decided_at`).
- [ ] **Step 1: Write the failing test** `the backfill's graph literal is defaultGraph()` — read `0002_leave_backfill.sql`, extract the text between `-- graph:begin` and `-- graph:end`, `JSON.parse` it, `expect(...).toEqual(defaultGraph())`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Write the SQL (run as `erp_migrator`; set `app.tenant_id` per tenant in a `DO` loop because RLS is forced on the owner too — see `scripts/hard-delete-tenant.ts:39`). **Step 4:** Run the test → PASS; `npm run migrate` → `workflow/0002_leave_backfill.sql applied`; in psql, `SELECT status, count(*) FROM workflow.request GROUP BY 1` matches `hr.leave_request` grouped by status.
- [ ] **Step 5: Commit** `feat(workflow): existing leave requests join the default workflow`.

---

### Task 10: Portal — leave page on the engine

**Files:**
- Create: `app/portals/projects/main/src/pages/workflow/workflow.models.ts` (re-declare `WorkflowStatus`, `Graph` types for the portal, matching contracts), `workflow-api.ts` (`decide`, `inbox`, admin calls), `workflow-history/workflow-history.ts` (timeline component)
- Modify: `pages/hr/hr.models.ts`, `hr-api.ts`, `leave/leave.ts|html`, `leave-request-table/*`, replace `leave-decision-dialog/` with a generic `pages/workflow/decision-dialog/decision-dialog.ts` (one button per `choices` entry, comment textarea required when the chosen state says so), `leave-request-dialog/*` (edit-and-resubmit mode)
- Read first: `.claude/skills/angular-structure` (invoke the skill), and follow `leave.ts` patterns (signals, OnPush, PrimeNG, `apiMessage`).

- [ ] **Step 1:** "To decide" view filters `r.workflow?.choices.length`; table shows the current level name and a "Stuck" tag; row actions: Decide (when `choices` non-empty), Edit & resubmit (when `canEdit`), Cancel (when `canCancel || workflow.canWithdraw`); row expansion shows `workflow-history`.
- [ ] **Step 2:** `npx ng build main` → no errors.
- [ ] **Step 3:** Browser check (`ng serve main`, :4201) as lina@acme.local (manager) and sami@acme.local: file → decide → correct → resubmit → approve; screenshot.
- [ ] **Step 4: Commit** `feat(portal): leave requests show their workflow; decide, resubmit, history`.

---

### Task 11: Portal — My approvals and the workflow editor

**Files:**
- Create: `pages/workflow/workflow.routes.ts` (`workflow/inbox` for everyone; `admin/workflows`, `admin/workflows/:id` behind the `tenantAdmin` guard copied from `admin.routes.ts`), `inbox/inbox.ts|html`, `editor/workflow-list.ts|html`, `editor/workflow-editor.ts|html`, `editor/level-card/level-card.ts|html`, `editor/assignments/assignments.ts|html`, `stuck/stuck-requests.ts|html`
- Modify: `module-menu.ts` (top item "Approvals" → `/workflow/inbox`; under Admin, "Workflows" → `/admin/workflows`), the main routes file that spreads `ADMIN_ROUTES`

- [ ] **Step 1:** Inbox: table of `inbox()` rows linking to `route`, Decide opens the generic decision dialog (needs `status`: fetch via the row's document page — shortcut: link only, decide on the document page).
- [ ] **Step 2:** Editor as a form, not a canvas: level cards (name; five source checkboxes, role multiselect and employee multiselect from `directory`; states list with name, fires any/all, comment required/optional, "goes to" dropdown: each level / Requester / Final approved / Final refused); first state labelled "pass state"; workflow settings panel with the four settings and their spec defaults; Save draft; Publish shows server validation messages; Assignments tab: department tree with a workflow dropdown per row ("inherit" = none). Stuck tab: list with Return / Move / Cancel, comment required.
- [ ] **Step 3:** `npx ng build main` → no errors. Browser check as `acme-admin`: build the 2-level Manager → HR workflow, assign to one department, run the correction loop with the two test users, make a request stuck and recover it; screenshots.
- [ ] **Step 4: Commit** `feat(portal): approvals inbox and workflow editor`.

---

### Task 12: Hand-over

- [ ] Update `docs/CURRENT_STATE.md`: new schema `workflow` (the one-time `CREATE SCHEMA` for existing databases and the cluster's postInitSQL), migrations through `workflow/0002`, the leave API change (approve/reject routes removed), the code-registered document types deviation, follow-ups (conditions on lines, mission order, authorization to leave, notifications, approver index).
- [ ] Commit `docs: current state after the approval workflow`.
