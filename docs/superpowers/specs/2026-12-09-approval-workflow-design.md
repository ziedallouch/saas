# Approval workflow engine — design (discussed with the owner 2026-12-09)

## Why

Today a leave request has one fixed approval step: the manager or an `hr.leave.approve` holder sets it to
approved or rejected. Real tenants (a factory with Administration, Production, … units) need **multi-level
approval they configure themselves**, per unit: "my manager approves at level 1, HR at level 2; if HR asks
for a change it comes back to me, I fix it, and it goes through level 1 and 2 again." The same engine must
serve leave, mission orders, authorizations to leave, a registry document, or anything a module adds later.

**Owner's rule:** wherever companies could reasonably differ, the behaviour is a **setting with a default**,
not a hard-coded choice.

## Goals

- One generic engine in `platform-core`; any module plugs a **document type** into it.
- Each tenant draws its own workflows: levels, the states of each level, lines from a state to where the
  request goes next, and which outcome means "valid".
- Workflows attach to units/departments; sub-departments inherit; a tenant default per document type.
- Clear answers to: who is in a workflow, who sees a request, who may move it.
- Full decision history on every request.
- First slice: engine + workflow editor + "My approvals" inbox + **leave moved onto the engine**.

## Non-goals (this slice)

- Conditions on lines (e.g. "more than 10 days → director") — agreed to do later as its own feature.
- Mission order and authorization to leave forms — next HR features, each mostly "form + use the engine".
- Notifications (mail/push), delegation / out-of-office, deadlines and automatic escalation timers,
  parallel branches, a drag-and-drop graph canvas.

## Anti-goals (a failure even if it "works")

- Anyone approving their own request.
- A request moving without a recorded decision, or along a line nobody drew.
- An in-flight request changing path because an admin edited the workflow.
- The leave becoming "approved" while its balance is not updated (or the reverse).

## Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| **A** | Shared `workflow` module in platform-core; modules call it through a contract and it calls back **in the same DB transaction** | Final approval and its effect (leave balance) commit together; follows the existing port pattern (`PEOPLE_DIRECTORY`); couples modules to the engine at code level (fine: one service) | **Chosen by the owner** |
| B | Same engine, talking through events (outbox + listeners) | Looser coupling for a future service split; but a window where the request is approved and its effect is not, and event infrastructure that does not exist yet | Rejected for now |
| — | Approval tables inside each module | Every module copies the logic | Rejected |
| — | External BPMN engine (Camunda, Flowable) | Heavy Java service on 4 GB nodes; tenant editor and unit/manager logic still to build | Rejected |

## Concepts

| Concept | Meaning |
|---|---|
| **Document type** | Something that can be approved, declared by its owning module's manifest: code (e.g. `hr.leave`), name, the feature it belongs to, its **read** and **approve** permissions (`hr.leave.read`, `hr.leave.approve`) |
| **Workflow** | A tenant's named approval path for one document type ("Standard 2 levels", "Production 3 levels") |
| **Version** | A published, immutable snapshot of a workflow. Editing works on a draft; publishing creates the next version |
| **Level** | One step. Has an order, a name, approver sources, and states. The first level is the entry level |
| **State** | A choice an approver makes at a level, named freely by the tenant (*Approved*, *Refused*, *To correct*) |
| **Line** | From one state of a level to exactly one destination: another level (earlier or later), **back to the requester**, **final: approved**, or **final: refused** |
| **Assignment** | Which workflow a document type uses for a department (and its subtree), or the tenant default |
| **Request** (instance) | One document going through one workflow version: current level, status, decision history |

## Who is in a workflow

- **The requester** — the employee the document is for.
- **The approvers of each level** — the union of the sources the tenant ticks (at least one):
  - ☐ the requester's **direct manager** (`hr.employee.manager_id`)
  - ☐ the **manager of the requester's department** (`hr.department_manager`)
  - ☐ **holders of role(s)** — users holding the role **and** whose scope on the document type's *approve*
    permission covers the requester (self / department subtree / tenant). So an HR Manager with department
    scope on Production approves only Production. A holder whose role lacks the approve permission is not
    eligible; the editor warns when a ticked role lacks it.
  - ☐ **named employees**
  - ☐ **anyone holding the document type's approve permission** whose scope covers the requester
    (whatever role gives it). *(My call: added so the default can match today's leave rule exactly.)*
- The requester is **always removed** from their own approver list.

## Settings (owner: "make those cases settings")

**Per level**

| Setting | Choices | Default |
|---|---|---|
| Approver sources | the four checkboxes above, combined | — (≥ 1 required) |
| States | free names, each with one line | Approved → next level / final approved; Refused → final refused; To correct → requester |

**Per state**

| Setting | Choices | Default |
|---|---|---|
| Fires when | **any one** approver chooses it / **all** current approvers choose it | any one |
| Comment | required / optional | required on any state whose line goes to final refused or back to the requester |

**Per workflow**

| Setting | Choices | Default |
|---|---|---|
| Requester is the only approver of a level | escalate to their manager's manager / skip the level / block | escalate |
| A level has nobody eligible | block / send to a fallback (named employee or role) | block |
| After the requester corrects and resubmits | restart at level 1 / return to the level that sent it back | restart at level 1 |
| Requester may withdraw | until the first decision / until the final decision / never | until the final decision |

"Block" means the submission (or the move into that level) is refused with a message naming the level and
why ("Engineering has no manager for level 1"), so no request is ever stranded where nobody sees it.

## Fixed rules (protect the system — not settings)

1. Nobody decides their own request.
2. Only a current approver of the request's **current level** acts, and only by choosing one of that level's
   states; the engine follows that state's line. Nobody jumps levels or sets a final outcome directly.
3. Every decision is recorded: who, when, level, state, comment, and the version.
4. A request keeps the workflow **version** it was submitted on until it ends (a resubmission after
   correction stays on the same version).
5. A version is refused at publish unless: ≥ 1 level; every level has ≥ 1 approver source and ≥ 1 state;
   every state has exactly one line; every level is reachable from level 1 (or from the requester via
   resubmission); from every level some final destination is reachable. Loops (correction cycles) are
   allowed as long as an exit exists.
6. Concurrent decisions: a decision names the level it was made against; if the request moved meanwhile it
   is refused with "the request changed meanwhile; reload it" (same pattern as leave's `setStatus`).

## Who sees a request

- The requester — always their own.
- Every **current** approver, and everyone who has **decided** on it (they keep seeing what they approved).
- Observers through the document type's read permission and its scope (`hr.leave.read` department/tenant),
  read-only.
- The tenant admin — all requests, to unblock stuck ones.
- The history is visible to everyone who can see the request.

## Who changes it

| Who | May |
|---|---|
| Current approver | choose a state of the current level (with comment when required) |
| Requester | edit and resubmit while the request is **with the requester**; withdraw per the setting |
| Tenant admin | configure workflows and assignments; **recover stuck requests** (below); never choose a state in place of an approver |

**Stuck requests (owner, 2026-12-09: fallback + admin actions).** A level can lose every approver while a
request waits (manager left or has no login, role revoked, department manager removed).
- The "nobody eligible" fallback setting also applies **live**: a waiting level with nobody resolves to the
  configured fallback person or role.
- Still nobody (or fallback = block): the request shows as *stuck* in the admin's list, and the tenant admin
  may **send it back to the requester**, **move it to another level** of the same version, or **cancel it**
  (cancel = the module's withdrawn effect). Each is recorded in the history as an admin action with a
  required comment. These are the only exceptions to rule 2.

Configuring workflows is **tenant-admin only**, like roles (`access/presentation/role.controller.ts`).
No new permission. *(My call: earlier I suggested a new permission; reusing tenant-admin is simpler.)*

## Which workflow a request uses

At submission: the workflow assigned to the requester's department for that document type; if none, the
nearest ancestor department's; if none, the tenant default. Its latest published version is pinned.

Every tenant gets a **default workflow per document type** when the type's feature is entitled
(owner, 2026-12-09: **one level, like today**): a single level with direct manager ☑ + department manager ☑
+ approve-permission holders ☑; states *Approved* → final approved, *Refused* → final refused,
*To correct* → requester. For leave this is today's rule, so nothing changes for existing tenants on release;
each tenant adds HR as level 2 in the editor when it is ready. A new tenant works before configuring anything.

## How a module plugs in (approach A)

- **Manifest** gains `documentTypes: [{ code, name, feature, readPermission, approvePermission }]`;
  `catalog:sync` registers them like features and permissions.
- **`WORKFLOW_API`** in `@erp/contracts` (called inside the caller's tenant transaction):
  `submit(tx, ctx, type, documentId)`, `resubmit(...)`, `decide(tx, ctx, requestId, levelId, stateId, comment)`,
  `withdraw(...)`, `status(tx, type, documentIds)` (current level, status, who can act, can-I-act/edit/withdraw),
  `inbox(tx, ctx)`.
- **Owning module implements a subject port** per document type, called by the engine in the same
  transaction: `onFinal(tx, documentId, 'approved' | 'refused')`, `onReturned(tx, documentId)`,
  `onWithdrawn(tx, documentId)`, and `summaries(tx, documentIds)` (title, requester, route) for the inbox.
- Approver resolution reads managers, department tree and employee↔user links through an HR-provided port
  (extend `PeopleDirectory`), the same way access does — workflow does not import the HR folder.

**Approvers are resolved live** (on read and on decide), not snapshotted at level entry: when a manager
changes, the new manager sees the pending request. "All approvers" counts against the set current at the
moment of each decision. *(My call.)*

## Leave on the engine (this slice)

- `hr.leave` becomes a document type. Submitting a leave request calls `submit`; the old single-step
  `decide` endpoint goes away (leave UI uses the engine's decide).
- Leave keeps its own statuses for its effects: `pending` while in a workflow or with the requester,
  `approved` / `rejected` set by `onFinal`, `cancelled` by `onWithdrawn` (and the existing
  cancel-before-start rule for approved leave stays a leave rule).
- Balance: pending days count as pending until final, exactly as today; approval moves them to taken in the
  same transaction.
- The requester may edit period/type/reason only while the request is **with the requester**; edits
  re-run leave's own checks (overlap, balance) on resubmit.
- **Migration:** existing pending leave requests start at level 1 of the tenant default workflow; decided
  ones keep their status and get a one-line history entry from `decided_by/decided_at/decision_note`.
- Report and planning keep reading "approved leave" from leave — unchanged.

## Storage

New schema `workflow` (`migrations/workflow/0001`): document_type (platform, from manifests), workflow,
workflow_version (levels/states/lines as validated rows or one validated jsonb — builder's choice),
assignment (tenant, document type, department nullable = default), request, decision. Tenant-scoped tables
follow the house rules: `tenant_id`, FORCE RLS, composite FKs, `erp_app` DML only.

## Screens (main portal)

- **Admin → Workflows**: list per document type; editor as a form, not a canvas — level cards (name,
  approver checkboxes, states each with a "goes to" dropdown and its settings), workflow settings, publish
  with validation errors shown on the offending level/state; assignments on the department tree.
- **My approvals**: one inbox across modules (from `inbox`), each row linking to the document.
- **On the document** (leave first): current level, who can act, the action buttons (one per state of the
  current level) for an approver, edit/resubmit/withdraw for the requester, and the history timeline.

## Tests

- Domain unit tests: publish validation (unreachable level, dead end, state without line), next-step
  computation for every destination kind, settings (escalate/skip/block, any/all, resubmit target).
- E2E: leave through two levels; HR sends back → requester edits → level 1 → level 2 → approved, balance
  updated in the same commit; self-approval refused; concurrent decision refused; version pinning after a
  republish; cross-tenant isolation on every workflow table.

## Calls made after the builder check (not discussed with the owner — check these)

- **"All approvers" states.** A choice on an "all" state is recorded as a decision and the request stays put;
  it fires once every *current* approver has chosen it. A choice on an "any" state fires at once, even over a
  half-done "all" state. A recorded choice cannot be changed. Publish refuses a level with more than one
  "all" state (two could split the approvers and deadlock).
- **Department-manager source** = the manager of the nearest department up the tree that has one (planning
  already treats a manager as covering the subtree). If the requester *is* that manager, the source moves up
  to the parent department's manager.
- **Escalate** = the requester's own manager: their direct manager, else the source above. If nobody, block.
- **Requester actions** (edit, resubmit, withdraw) belong to the employee the request is for **and** to
  whoever filed it on their behalf (today an `hr.leave.write` holder can file for someone without a login).
  The withdraw setting binds both; there is no separate HR cancel of a request in a workflow.

## Left to the builder

Table shapes, endpoint paths, jsonb-vs-rows for a version's graph, how the default workflow is seeded on
entitlement, the inbox query strategy, Angular component split (follow the `angular-structure` skill).
