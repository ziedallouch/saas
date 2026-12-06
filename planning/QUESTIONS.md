# Open questions for the owner

Raised by the task runner. Each one parks a task in `Task_Plan.md`, marked `- [?]`.
Answer here or in chat; the runner turns them back into `- [ ]` and does them.

Ordered by what blocks the most work.

---

## Q1 — Do pack changes reach existing subscriptions, or only new ones?

**Phase 0 · blocks the Phase 3/4 schema. Answer this one first.**

If a pack change reaches existing subscribers, a pack is a living object and a
subscription just points at it. If it reaches only new ones, **packs need versioning** and
each subscription pins the version it bought.

This cannot be retrofitted cheaply: it changes `PackFeature`, `Subscription` and every
entitlement lookup. It also decides whether "we added a feature to Growth" is a silent
upgrade for 200 existing clients or a migration you run deliberately.

**My recommendation: version the packs, subscriptions pin a version.** Slightly more
schema now, and it is the only option that lets you change pricing and composition without
silently altering what people already pay for. It also gives you the impact preview
(`"this affects 47 tenants"`) the plan already asks for in Phase 4.

---

## Q2 — Is read-only a third entitlement state?

**Phase 0 · decide now or never (`ERP_SaaS_Documentation.md` §9).**

Today a module is entitled or soft-locked. A third state would let a downgraded client
read historical data but create nothing.

Your own documentation calls it "nicer experience, weaker upsell lever", and warns that
bolting it on later is the expensive path.

**My recommendation: skip it. Two states.** Soft-lock already keeps the data intact and
makes re-upgrade instant, which is the commercial argument that matters. A third state
multiplies every entitlement check and every navigation rule by 1.5 for a benefit you have
not yet had a client ask for. If you disagree, model it now — not later.

**Answer (owner, 2026-11-22): recommendation taken: two states, no read-only.** A
downgraded module is soft-locked: data kept, screens locked, re-upgrade instant.

---

## Q3 — Which module is second?

**Phase 0 · decides what the plugin contract must generalise over.**

HR is people-centric. If the second module is also people-centric, the contract will fit
both by accident and break on the third.

**My recommendation: something document-centric — Inventory/Stock, or CRM/Sales.** It
stresses different parts of the contract (documents, lines, stock movements, approval
chains) and proves the feature/permission/navigation model is not HR-shaped. You already
have deep domain knowledge of both from DUX.

---

## Q4 — Confirm HR feature granularity

**Phase 0 · `OWNER:` — not mine to answer.**

Is `employee` / `leave` / `attendance` / `payroll` the right set of separately sellable
units? The question is commercial, not technical: each one becomes a thing a client can
buy or not buy, and a `@RequireFeature` boundary in the code.

Worth knowing before you answer: splitting is cheap now and expensive later (a feature that
ships bundled cannot be unbundled without re-pricing existing subscriptions), but every
split adds a boundary to test.

**Answer (owner, 2026-11-22): recommendation taken: three features, payroll deferred.**

| Feature | Covers | Requires |
|---|---|---|
| `hr.employee` | staff directory, contracts, departments and reporting lines | — |
| `hr.leave` | leave requests, approvals, balances | `hr.employee` |
| `hr.attendance` | time and attendance tracking | `hr.employee` |

Org structure is inside `hr.employee`: leave approval needs each person's manager.

---

## Q5 — Who assigns features to packs, and who sets prices?

**Phase 0 · `OWNER:` — not mine to answer.**

These are two separate recurring decisions, and the plan already requires them to be two
separate permissions (`product-admin` vs `pricing-admin`). The question is which human
holds each, because that decides whether one person can both invent a feature and price it.

---

## Q6 — MVP pack tiers and pricing

**Phase 0 · `OWNER:` — not mine to answer.**

Starter / Growth / Enterprise: which features in each, at what price. Blocked behind Q4
(you cannot compose packs from features that are not yet defined) and shaped by Q1.

---

## Q7 — Payment provider, and does it actually serve Tunisia?

**Phase 0 · blocks Phase 5.**

Your documentation recommends **Stripe** (§13), with "or a local/regional PSP if needed for
market compliance".

**Flag before you plan around Stripe: check whether Stripe can onboard a Tunisian
business.** Stripe's supported-countries list is narrow, and I believe Tunisia is not on
it — but I have not verified this, and it would be a serious thing to discover in Phase 5.
If it is not supported, the realistic options are a local PSP (Paymee, Flouci, Konnect,
ClicToPay) or billing through an EU entity.

**Please confirm the merchant country before anything else here.** The answer changes the
Billing Service design: local PSPs generally do not offer Stripe-style subscription
billing, so recurring billing, proration and dunning would become yours to build rather
than the provider's.

---

## Q8 — Statutory retention for financial records

**Phase 0 · needs a qualified lawyer, Tunisian + EU.**

How long must invoices and financial records be kept, and what may be deleted on a GDPR
erasure request? This shapes the hard-delete design: some rows must survive a tenant's
deletion.

I am not able to answer this and should not guess — a wrong retention period is a legal
exposure, not a bug. Your plan already says "with a qualified lawyer", which is right.

**One technical note for whoever asks:** the conflict is between GDPR erasure and statutory
retention of invoices. The usual resolution is that financial records are retained under a
legal obligation while personal data elsewhere is erased — which means your hard-delete
needs a per-table rule, not one switch. Worth designing for even before the legal answer
arrives.

**Built on that note (2026-11-04):** hard delete honours a per-table rule. A table commented
`erp:retain` has its rows copied to `platform.retained_record` (no app access) before the tenant
is deleted. Assumed until you answer: only `subscription_change` (the prorations charged or
credited) is retained, with no expiry — the retention period is exactly what this question asks.
Changing the set is one `COMMENT ON TABLE` per table in a migration.

---

## Q9 — Environments: what does "namespaces per environment" mean on this cluster?

**Phase 1 · parks "Set up namespaces per environment (dev/staging/prod)".**

The cluster is explicitly non-production (README, CURRENT_STATE §1), and its namespaces
(`argocd`, `erp-data`, `erp-apps`, `erp-platform`) are a listed invariant. A second
environment on the same two 4 GB VMs means a second Postgres, Redis and Keycloak, and the
memory budget has ~800 MB headroom per node, which is not enough for that.

**My recommendation:** this cluster is `dev` only. `staging` and `prod` are separate
clusters, decided together with the production cluster. Mark the task done as "one env
per cluster" and drop the per-namespace split.

---

## Q10 — Message broker and observability stack: now, later, or lighter?

**Phase 1 · parks "Deploy message broker" and "Set up observability stack".**

Neither fits the current memory budget (README → Memory budget). Kafka alone wants more
than node-2 has spare, and Prometheus + Loki + Tempo is roughly 1–1.5 GB. README already
says the observability stack is "waiting on something to observe".

**My recommendation:**
- **Broker:** use **Redis Streams** on the Redis that already exists for the Phase 4
  events (`subscription.changed` → cache bust). Bring in RabbitMQ only when a consumer needs
  durable delivery that Redis without persistence cannot give. That is a trigger, not a date.
- **Observability:** defer until the first service runs in the cluster. Then start with
  only Prometheus and Grafana, with tight limits, and add Loki/Tempo when the VMs get more RAM.

---

## Q11 — Push to GitHub so CI runs the isolation suite

**Phase 3 · parks "Write automated cross-tenant access tests … Run in CI on every commit".**

The tests exist (`@erp/testing`, `@erp/nest-platform`) and pass locally on PostgreSQL 14.
`.github/workflows/app.yml` runs them on 17.2 for every push, but it has never run: the
work was done on the `MSI` workstation, which cannot push (the GitHub SSH key lives in
WSL on the other machine). Not a decision, an action only the owner can take.

**My recommendation:** push `main` from the WSL workstation, check the `app` workflow
goes green, then tick this task.

---

## Q1 follow-up — the catalog schema was built on the recommendation

**2026-11-03.** At the owner's request the catalog (migration `platform/0003_catalog.sql`)
was built assuming the Q1 recommendation: `pack` → `pack_version` (price, cycle,
`published_at`) → `pack_feature`; a published version cannot change. If the answer is
"pack changes reach existing subscribers", drop `pack_version` and hang `pack_feature` off
`pack` — a small migration now, before anything references it.

---

## Q12 — How do platform staff list and search tenants?

**Phase 4 · parks "Tenant Service: list/search tenants for platform staff".**

Every query from a service runs as `erp_app` under RLS with one tenant set, so even a
super-admin can read only the one tenant named in `actingOnTenantId`. The admin portal
needs a tenant list (support "views tenants"). Options:

1. **A second database role for platform-core's admin routes** (`erp_platform_read`) with a
   policy that lets it read `platform.tenant` metadata only — id, name, status, created_at —
   and nothing tenant-owned. The tenant-request path never holds that role.
2. **A `SECURITY DEFINER` function** returning that metadata. Simpler, but it runs as
   `erp_app`, so any tenant request could call it and list every tenant's name — a leak.
3. **A separate directory table** without RLS, kept in sync — duplicated state.

**My recommendation: option 1.** It keeps the rule "the tenant path cannot see other
tenants" structural, not a matter of discipline, and the second role is one more line in
`dev/initdb/01-roles.sql` and the CNPG `managed.roles` (an infrastructure change to apply
later, in the DevOps phase).

**Also blocked by this (2026-11-04):** the pack **impact preview** ("this affects 47 tenants")
needs to count subscriptions across tenants, which RLS forbids `erp_app` for the same reason.
With option 1, `erp_platform_read` would also get a count-only view of `platform.subscription`
(pack version → number of tenants), still nothing tenant-owned. Under versioned packs (Q1) the
preview mostly reads "0 existing tenants affected", so it is low priority.

---

## Q13 — Proration policy on a pack change (assumed, built)

**2026-11-04 · Phase 4 · does not block; the Subscription Service was built on the assumption below.**

When a tenant changes pack mid-period, what happens to the money?

**Assumed (Stripe's default):** the change applies **at once**, both directions. The price
difference is **charged on upgrade, credited on downgrade**, for the share of the period
that remains (to the millisecond, rounded to the cent). The billing period does not move.
Each change is recorded in `platform.subscription_change` with that amount; invoicing it is
Phase 5.

Common alternatives, each a small change in `prorate.ts` / `SubscriptionService.change`:

- **Downgrades take effect at period end** (no credit; the tenant keeps the features until
  renewal). Popular because it avoids refunds — but the soft-lock (§9) then waits too.
- **No credit on downgrade** — immediate, but the unused part is not refunded.

Also not decided, so refused for now (409): changing **billing cycle** (monthly ↔ yearly)
or **currency** mid-subscription. Both need a rule for resetting the period.

Your answer: ...

---

## Q14 — Event publishing needs a broker (Q10) and a cross-tenant worker role (Q12)

**2026-11-04 · Phase 4 · parks "Wire up event publishing for tenant/subscription lifecycle changes".**

Reliable lifecycle events (`subscription.changed`, `tenant.suspended`, …) need a
**transactional outbox**: the event row is written in the same transaction as the change,
and a relay publishes it to the broker afterwards, so a crash cannot lose one. Billing will
depend on these, so "publish after commit, best effort" is not enough.

Two things block it:

1. **Which broker** — Q10. My recommendation there stands: Redis Streams on the existing
   Redis until a consumer needs durable delivery.
2. **Who reads the outbox.** It holds every tenant's events. Under RLS, `erp_app` sees one
   tenant at a time, so the relay cannot drain it — the same wall as Q12's tenant list. The
   shortcuts leak: a `SECURITY DEFINER` drain function would let any tenant request read or
   consume other tenants' events.

**My recommendation:** answer Q12 with option 1, and give the same second role
(`erp_platform_read`, or a sibling `erp_platform_worker`) `SELECT` and `UPDATE published_at`
on the outbox only. The tenant request path never holds it. Then the outbox + relay is a day's
work, and the direct Redis cache bust becomes its first consumer.

Until then nothing is lost: subscription and status changes already bust the gateway cache
directly after commit, with the TTL as the safety net.

Your answer: ...

---

## Q12 follow-up — a module's default roles reach new tenants only

**2026-11-22 · Phase 4 · no task parked; noting a consequence of Q12.**

Module manifests now declare default roles (`roles: [{ name, permissions }]`). `catalog:sync`
stores them as templates and each **new** tenant gets a copy (`is_system = true`) when it is
created. A role added or changed in a later deploy does **not** reach tenants that already
exist: copying it to them means walking every tenant, which is the same cross-tenant read Q12
is about.

Nothing needs doing before the first real tenant. Once Q12 is answered with a second role,
`catalog:sync` can re-seed every tenant in the same step (create missing system roles, replace
their permissions, bust members' cached permissions).

Your answer: ...

---

## Q15 — Where do soft-delete exports live, and what sends the email?

**2026-11-22 · Phase 4 · parks "Auto-trigger export at soft-delete and email the client the link".**

The export itself is built (`exportTenant()`, `GET /export`). What this task adds, storing it
and emailing a link, needs three things nobody has decided:

1. **Storage.** The file has to outlive the request and the 30-day grace period. Options:
   - **S3-compatible object storage** with a time-limited signed link. On this cluster that
     means MinIO, about 256–512 MB on a node that has ~800 MB headroom, plus a backup story.
     An external bucket costs nothing on the nodes.
   - **A Postgres table** (`bytea`): no new component, but tenant dumps inflate the database
     and its backups.
2. **Email.** No mail provider is chosen and no Notification Service exists. The address
   is in Keycloak only (the tenant-admin user), so sending also needs a Keycloak admin
   lookup, which waits for the Phase 2 work.
3. **The link's lifetime.** It must last at least until hard delete (30 days), or be
   re-issuable by support.

**My recommendation:** an external S3-compatible bucket (no memory on the nodes), signed
links valid 30 days, and any transactional-email provider over SMTP. With those three named,
it is a day's work: generate on the `suspended → soft_deleted` transition, outside the
request, then email once Keycloak is up.

Your answer: ...

---

## Q16 — HR approval chains: how many levels, and who stands in?

**2026-12-06 · Phase 6 · parks "Implement HR relationship-based checks — approval chains".**

The relationship checks that need no decision are built:

- **Self-access**: everyone reads their own record, leave and attendance without a permission.
- **Direct manager** (`employee.manager_id`) decides leave and corrects attendance for their reports.
- **Department manager** (`department.manager_id`) confirms and overrides planning over the whole subtree.
- Nobody decides their own request, even with `hr.leave.approve`.

What remains is the *chain*, which is a policy choice:

1. **Levels.** One approver (today), or manager then manager's manager, or a count per leave type
   (e.g. unpaid leave needs two)?
2. **Absent manager.** When the direct manager is missing, on leave or has left: does the next one up
   decide, or only someone holding `hr.leave.approve` (today)?
3. **Order.** Sequential (level 2 sees it only after level 1 approves) or any one of the chain?

**My recommendation:** keep one level and add one rule: when the employee has no active direct
manager, the manager of the employee's department (then of each parent department) decides. That is
derived from the org tree, needs no new table, and covers the common "manager left" case. Multi-level
sequential approval only when a customer asks, as a per-leave-type setting.

Your answer: ...
