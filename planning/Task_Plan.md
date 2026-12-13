# ERP SaaS — Task Plan

Phased breakdown, roughly sequential but with overlap possible between phases 2–4.

**Build order (owner, 2026-11-03): application first, DevOps after.** Work the phases in
this order: 0 → 3 → 4 → 6 → 7 → 5 → 8, then 1 → 2 → 9. The gateway-side items of
Phase 2 (token validation, rejecting missing `tenant_id`, the `tenant_id` XOR platform-role
check) are application code — do them with Phase 4. Everything that deploys to or
configures the cluster or Keycloak waits. Develop against the local Postgres in `app/dev/`.

**Next (owner, 2026-11-29): the subscription front first.** Work the "Subscription front"
block at the top of Phase 7 before Phase 6 (HR), then resume the order above.

## Decisions locked in

These are settled — do not re-litigate during build:

| Decision | Choice |
|---|---|
| Tenancy model | **Hybrid, launching shared**: one DB + `tenant_id` + RLS; `isolation_mode` field and tenant resolution layer built day one |
| Keycloak scope | **Pure IdP** — issues `tenant_id` + `roles` only; no pack/subscription data ever synced in |
| Entitlement resolution | **Gateway reads Redis once per request**, forwards result in trusted context; services re-check from context, never call Redis again |
| Cache layering | **None at launch** — no in-process cache on top of Redis |
| Cache invalidation | Event-driven bust on subscription change; TTL (30–60s) is the safety net |
| Missing entitlement context | **Fail closed — deny** |
| Module downgrade | **Soft-lock** — data untouched, access blocked in entitlement layer |
| Tenant deletion | **Staged**: suspended → soft-deleted (30–90d grace) → hard delete |
| Stack | **Angular** (frontend) · **NestJS** (backend) · **PostgreSQL** · Keycloak · Redis · Kubernetes |
| Next.js | **Rejected** — React frontend framework; with Angular it is a bare API server lacking DI, guards, job scheduling |
| First module | **HR**, with a second module immediately after |
| Keycloak realms | **Single shared realm, tenant = group**; `tenant_id` as a *group* attribute. Realm-per-tenant deferred to the same enterprise trigger as dedicated DBs |
| Authorization model | **RBAC + scope** (`self`/`department`/`tenant`). ABAC rejected |
| Permission format | Fixed `module.resource.action` convention, locked before the first module ships |
| Custom tenant roles | **Application DB, never Keycloak.** `UNIQUE (tenant_id, name)` makes cross-tenant name collisions structurally impossible |
| Permissions in token | **Never** — resolved server-side, cached in Redis |
| Navigation | Server-composed from entitlement ∩ permissions. **Not-entitled = greyed + upgrade prompt; no-permission = hidden entirely.** Never collapse the two |
| Entitlement unit | **Feature**, not module — packs may include HR with or without Payroll. Routes declare `@RequireFeature` |
| Feature registration | **Versioned manifest + migration**, never runtime self-registration. New features inert until an admin assigns them to a pack |
| Feature deletion | **Never hard-delete** — mark deprecated. Active subscriptions and historical invoices reference them |
| Platform roles | In **Keycloak** (unlike tenant roles). Feature-assignment and price-setting are **separate** permissions |
| Platform vs tenant realm | **One realm, separated by roles.** Token has either `tenant_id` or a platform role — **never both** |
| Payroll | **Deferred** out of HR MVP — most locale-specific, largest scope risk |
| Internal transport | **REST over HTTP/JSON.** gRPC buys typed contracts and lower latency, and costs proto tooling, codegen in CI, and harder debugging. Nothing here is latency-bound: the gateway reads Redis once per request and services re-check from the context envelope, so the hot path is not service-to-service at all. `@erp/contracts` already gives shared types. Revisit only if profiling shows a synchronous call is the bottleneck |

---

## Phase 0 — Planning & Design (1–2 weeks)
- [x] ~~Finalize tenancy model~~ → **shared DB + `tenant_id`, hybrid-ready**
- [x] ~~Define first module~~ → **HR first, second module immediately after**
- [?] **Decide which module is second** — it determines what the plugin contract must generalise over
- [x] ~~**OWNER: confirm HR feature granularity**~~ → **`hr.employee` (incl. org structure),
      `hr.leave` and `hr.attendance`, both requiring `hr.employee`; payroll deferred** (Q4)
- [?] **OWNER: who assigns features to packs, and who sets prices?** Recurring decisions,
      separate permissions — someone must own each
- [?] **OWNER: do pack changes reach existing subscriptions or only new ones?**
      If "only new", **packs need versioning** and subscriptions pin to the version bought —
      a schema decision that must be made before Phase 4
- [?] Define MVP pack tiers and pricing (Starter / Growth / Enterprise)
- [x] ~~Design domain model~~ → see documentation §5 (incl. `isolation_mode`, tenant status)
- [x] ~~Choose tech stack~~ → **Angular + NestJS + PostgreSQL**
- [x] ~~Confirm API style~~ → **REST over HTTP/JSON** for internal service-to-service calls
- [?] Choose payment provider (e.g. Stripe) and confirm regional compliance needs
- [x] ~~Draft high-level architecture diagram~~ → see `architecture.mermaid`
- [x] ~~**Decide: is read-only a third entitlement state?**~~ → **no: two states, entitled or
      soft-locked** (Q2)
- [?] **Confirm statutory retention rules** for financial records (Tunisian + EU) with a
      qualified lawyer; this shapes the hard-delete design

## Phase 1 — Kubernetes Infrastructure Foundation (2–3 weeks)
- [ ] Provision Kubernetes cluster (managed: EKS/GKE/AKS, or self-managed)
- [?] Set up namespaces per environment (dev/staging/prod)
- [ ] Install ingress controller + cert-manager, configure TLS
- [ ] Set up GitOps pipeline (ArgoCD/Flux) and Helm chart structure
- [ ] Set up CI pipelines (build, test, image push) per service
- [ ] Deploy PostgreSQL (operator or managed service)
- [ ] **Deploy PgBouncer** for connection pooling
- [ ] **Deploy Redis (HA)** — backs per-request entitlement lookups
- [?] Deploy message broker (Kafka/RabbitMQ)
- [?] Set up observability stack: Prometheus/Grafana, Loki/ELK, Jaeger/Tempo
- [x] ~~Configure secrets management (Sealed Secrets or Vault)~~ → **Sealed Secrets**, controller installed by Terraform (CURRENT_STATE §3); sealing the 5 credentials is still open there

## Phase 2 — Identity & Access (Keycloak) (2 weeks)
> **Scope guard:** Keycloak is a pure IdP. If a task here mentions packs, subscriptions
> or module entitlements, it belongs in Phase 3, not here.

- [ ] Deploy Keycloak (HA) with dedicated PostgreSQL backing store
- [x] ~~Design realm strategy~~ → **single shared realm, tenant = Keycloak group**
- [x] Configure clients: SPA (public, PKCE), backend services (confidential) — dev realm
      `app/dev/keycloak/erp-realm.json`: the two portals, and `erp-platform-core` (service account,
      manage-users + view-realm) for tenant provisioning. Cluster Keycloak does not import the realm yet
- [x] Define roles: global (super-admin, support) and tenant-level roles — realm roles in the dev realm;
      `tenant-admin` is the only tenant-level Keycloak role, module roles stay in Postgres
- [x] Configure token claims: **`tenant_id` and platform roles ONLY** — no `active_modules`,
      no `pack_id`, no tenant-defined roles, no permission lists — dev realm: `tenant_id` + `aud erp-gateway`
      mappers per client, realm roles; real tokens verified by `TokenVerifier` (local Docker Keycloak 26.0.7)
- [x] Set `tenant_id` as a **group attribute**, not per-user (per-user attributes drift) — group
      `/tenants/acme`, user-attribute mapper resolving group attributes; verified in real tokens.
      *shortcut: a user in two tenant groups gets one of the two values silently — provisioning must prevent it*
- [x] **Reject tokens with missing/empty `tenant_id` at the gateway** (fail closed) — `TokenVerifier`
      in `@erp/gateway`; also rejects a `tenant_id` that is not one uuid
- [x] Define **platform roles**: `super-admin`, `product-admin`, `pricing-admin`, `support`,
      `support-write` — feature-assignment separate from price-setting — realm roles in the dev realm,
      same names as `PlatformRole` in `@erp/contracts`
- [x] Enforce the invariant: **a user never holds both `tenant_id` and a platform role**,
      at provisioning AND validated at the gateway — gateway: `TokenVerifier` → 401, flagged `security`;
      provisioning: `KeycloakAdmin` refuses an existing user in another group or holding a platform role.
      *shortcut: the service account's manage-users could still grant any role — fine-grained admin permissions before go-live*
- [ ] Separate Keycloak **groups for staff** with MFA enforced at group level *(group `/staff` exists in
      the dev realm; MFA not configured)*
- [x] Separate **OAuth clients** for admin portal vs tenant portal — distinct redirect URIs,
      shorter session timeout on admin — `erp-admin-portal` (:4200, 15-min idle) and `erp-tenant-portal` (:4201)
- [x] Implement token validation middleware in API Gateway, verifying against
      **locally cached JWKS public keys** (no per-request call to Keycloak) — `TokenVerifier`:
      RS256 pinned, iss/aud/exp/nbf/typ, unknown `kid` refreshes at most once a minute. Tested
      with locally generated keys only — no real Keycloak token yet, and no HTTP gateway to mount it in
- [x] Automate tenant group + first `tenant-admin` user provisioning on signup — backend half: the provisioning
      orchestration in Phase 4. The signup screen that calls it is Phase 7
- [ ] (Optional) Set up LDAP/AD federation for enterprise tenants

## Phase 3 — Data Layer Foundations (2 weeks) — **DO BEFORE Phase 4**

Everything here is what makes the hybrid additive later instead of a rewrite. Retrofitting
any of it onto a live system is significantly harder.

- [x] **Build the tenant resolution layer** — reads `tenant_id` from request context,
      branches on `Tenant.isolation_mode`, returns connection. Only the `shared` branch is
      implemented; the `dedicated` branch is a stub. All data access goes through this.
      → `TenantConnectionProvider` in `@erp/nest-platform`
- [x] **Enable PostgreSQL Row-Level Security** on every tenant-scoped table — enabled + forced; `@erp/testing` checks every `tenant_id` table from catalog metadata
- [x] Set `app.tenant_id` session variable on connection checkout — `SET LOCAL` per transaction in `TenantConnectionProvider.run`
- [x] Add `isolation_mode` to the Tenant model (always `shared` at launch) — `platform.tenant`, migration 0001
- [x] Enforce schema rules: `tenant_id` directly on every tenant-scoped table (never
      join-derived); surrogate PK + separately indexed `tenant_id` (**not** a composite PK)
- [?] **Write automated cross-tenant access tests** — attempt to read another tenant's
      data and assert failure. Run in CI on every commit. *(Tests written and passing
      locally; CI has never run — Q11)*
- [x] Build **table enumeration from schema metadata** (never a hardcoded list) — reused by
      export, hard delete, and future tenant migration → `tenantTables()` in `@erp/nest-platform`,
      FK dependency order (reverse it for delete)
- [x] Create the RBAC schema: `Role (UNIQUE tenant_id, name)`, `RolePermission`, `UserRole (scope)` — migration 0002
- [x] Create the catalog schema: `Feature (status)`, `PackFeature`, `FeaturePrerequisite`,
      `PackChangeAudit` — migration 0003. **Assumes Q1 = versioned packs**: `pack_feature`
      hangs off `pack_version`, a published version is frozen by trigger; features cannot be
      deleted and the audit is append-only (grants)
- [x] **Design the admin data path deliberately** — platform users have no `tenant_id`, so
      RLS denies by default. Admin queries set tenant context explicitly and log every
      access. This is the most likely future cross-tenant leak; do not let it grow ad hoc
      → `ctx.platform.actingOnTenantId` through `TenantConnectionProvider`; logged to
      `platform.admin_access_log` (append-only, migration 0004) before the access, under RLS
- [x] **Lock the permission naming convention** `module.resource.action` — inconsistent
      formats registered by modules can never be fully cleaned up afterwards
      → `PERMISSION_PATTERN` in `@erp/contracts` + the same CHECK on `platform.role_permission`, both tested

## Phase 4 — Core Platform Services (3–4 weeks)
- [x] Build Tenant Service (CRUD, lifecycle states) → `services/platform-core`, first NestJS
      service: create (super-admin), read own / admin target, staged status transitions
      with role checks. Signed-envelope middleware in `@erp/nest-platform`
- [?] Tenant Service: **list/search tenants for platform staff** — RLS shows one tenant at a time (Q12)
- [x] Tenant Service: **provisioning orchestration** — Keycloak group + first `tenant-admin`
      user, initial subscription — `POST /admin/tenants/provision` (super-admin): tenant → subscription →
      group `/tenants/<id>` + tenant-admin via the confidential client `erp-platform-core`. No shared transaction:
      a failed step names the tenant; retry with `/admin/tenants/:id/subscription` or `/admin-user` (idempotent).
      Verified against the local Keycloak. The user gets no password: Keycloak's action email needs SMTP (Q15)
- [x] Build Catalog Service (Modules, Features, versioning) — read side: `GET /catalog`, `GET /admin/catalog/unassigned-features`. Registration is the manifest migration step below; "versioning" = deprecate, never delete (pack versions are the Pack Service)
- [x] Build Pack Service (Pack definitions, pricing, module bundling) — `/admin/packs`, `/admin/pack-versions/:id/{features,price,publish}`: draft → compose (product-admin) → price (pricing-admin) → publish (product-admin, assumed) → frozen; new draft copies the last version
- [x] Build Subscription Service (tenant↔pack link, upgrade/downgrade, proration logic) — migration 0006 (RLS), `/subscription`, `/admin/tenants/:id/subscription`. Super-admin only for now; proration policy assumed (Q13)
- [x] **Implement gateway entitlement resolution**: one Redis read per request, fallback to
      Subscription Service on miss, forward result as trusted request context
      — `services/gateway` `EntitlementResolver` (Redis `tenant:{id}:entitlement`, TTL 45s; Redis down → core;
      both down → `EntitlementUnavailable`/503), platform-core `GET /entitlement`, `mintTenantContext`.
      Not yet an HTTP gateway: JWKS validation and routing are the Phase 2 gateway items
- [x] **Implement service-level re-check from context** (defense in depth) —
      **absent context = deny**, never assume allowed
      — `@RequireFeature` in `@erp/nest-platform`: no context, platform context, inactive tenant or missing
      feature all deny (403 `FEATURE_NOT_ENTITLED` / `TENANT_INACTIVE` / `CONTEXT_INVALID`)
- [x] **Implement event-driven Redis invalidation** on subscription change (TTL is the
      safety net, not the mechanism)
      — platform-core `EntitlementCache.bust()` after commit on subscribe, pack change and tenant status
      change. A direct DEL for now: no broker yet (Q10); becomes the consumer of the event-publishing task
- [x] **Add entitlement check to the job scheduler** — background jobs bypass the gateway,
      so a disabled module will otherwise keep running recurring reports/invoices
      — `jobContext()` in `@erp/gateway`: skips on missing feature, inactive/unknown tenant or unresolvable
      entitlement; otherwise a system-principal envelope with only the job's declared permissions.
      The scheduler itself does not exist yet; it must dispatch only through this
- [x] Build the **permission resolution layer**: user → tenant roles → effective permissions,
      cached in Redis alongside entitlements
      — platform-core `GET /permissions` (union of roles, most permissive scope); gateway
      `resolveRequest()` reads both keys in one MGET. No bust on role change yet (no role management);
      departmentId/employeeId wait for HR
- [x] Build the **NestJS `@RequirePermission` guard** (declarative, checks permissions never roles)
      — one AccessGuard behind both decorators, fixed order permission → status → feature, so a user
      without the permission never sees FEATURE_NOT_ENTITLED (Documentation §10). Denials are logged, not yet persisted
- [x] Implement **scope enforcement in the query layer** (`self`/`department`/`tenant`),
      applied alongside the RLS tenant filter
      — `scopeFilter()` in `@erp/nest-platform`: a WHERE predicate per permission; department = subtree
      (assumed, per Server_Architecture §4.2). Fails closed until HR fills employeeId/departmentId
- [x] Build tenant custom-role management (create/edit roles from the permission list)
      — `/roles` (list/create/edit/delete), tenant-admin only via the new envelope flag `tenant.admin`;
      system roles frozen; members' cached permissions busted. Permissions format-checked only until the
      manifest step; assigning roles to users comes with user management
- [x] Tenant user management — `GET/POST /users`, `PUT /users/:id/status`, `PUT /users/:id/roles` (tenant-admin
      only; temporary password via Keycloak; disabled users resolve to no permissions) and the Users / Roles pages
      in the main app. Not done: email invites, admin password reset, more than one tenant-admin, seat limits
- [x] Seed default system roles per module (`is_system: true`)
      — manifest `roles: [{ name, permissions }]` → `platform.system_role` templates (migration 0011, names
      global, checked at sync); `createTenant` copies them all into the new tenant. Existing tenants are not
      re-seeded on a later sync until Q12 (see "Q12 follow-up")
- [x] Keep `tenant-admin` a **platform** role — it must NOT implicitly grant module
      permissions such as `hr.payroll.read`
      — `tenant.admin` gates /roles only; AccessGuard reads permissions[] alone (test: admin without
      `hr.payroll.read` is denied)
- [x] Build **feature-level entitlement** (not module-level): Redis caches the active
      feature set; routes declare `@RequireFeature` — feature codes end to end: catalog → pack → subscription →
      gateway cache → envelope → guard
- [x] Build the **manifest migration step**: syncs module manifests into Catalog, validates
      feature prerequisites at deploy time, marks removed features deprecated (never deletes)
      — `npm run catalog:sync -- <manifest.json>` as erp_migrator, one transaction per manifest; also
      registers permissions (migration 0007), which tenant roles are now checked against. Refuses missing,
      deprecated, still-required and cyclic prerequisites
- [x] Build **pack composition validation** against feature prerequisites — reject an
      invalid pack at configuration time, not at subscription
      — 400 when a draft's features are set without their prerequisites; checked again at publish (409)
      together with deprecated features, since a manifest can change either after composing
- [x] Build admin-portal **feature-to-pack assignment** — new features entitled to nobody
      until explicitly assigned (a human business decision)
      — backend done (manifest registers inert; `PUT /admin/pack-versions/:id/features`); the portal screen is Phase 7
      — `/packs` in the subscription app: draft → tick features → save → publish; published → New draft
- [x] Build **impact preview** before committing a pack change ("this affects 47 tenants") — Packs page, **Subscribers** panel: tenants per version (`GET /admin/packs/:id/subscribers`, any staff role) and, for super-admin, **Move N to vX** (`POST /admin/pack-versions/:id/move-subscribers`: every active tenant on another version of the pack gets the per-tenant prorated change, with its own audit row, access-log entry and cache bust; non-active ones are skipped, refusals listed). Counted from `platform.pack_subscriber` (migration 0015), a trigger-kept global mirror of `subscription`, since RLS blocks a cross-tenant count (Q12). shortcut: the move runs in the request; a background job once it takes minutes
- [x] Build **`PackChangeAudit`** — who, when, before/after state, tenants affected — every Pack Service write, same transaction. `tenants_affected` is 0 by construction under versioned packs (Q1); revisit if Q1 says otherwise
- [x] Make **feature removal from a pack a higher-privilege operation** than addition — a draft dropping
      an active feature the latest published version sells needs super-admin (403 otherwise); no second approver
- [x] Build the **unassigned-features view** in the admin portal ("registered but in no pack")
      — backend done (`GET /admin/catalog/unassigned-features`); the portal screen is Phase 7
      — top of `/packs`; refreshed after each pack write
- [x] Build `GET /api/me/navigation` — entitlement ∩ permissions. Not-entitled returns
      `status: locked` (greyed + upgrade prompt); no-permission omits the item entirely
      — platform-core `GET /me/navigation` from manifest `navigation` items (migration 0008); permission
      checked first, so a user without it never sees a locked item
- [x] **Audit-log permission-denied events**, not only successes — AccessGuard reports each denial to an
      `ACCESS_AUDIT` sink before answering; platform-core writes `platform.security_event` (migration 0009,
      RLS, append-only). A failed write logs and still denies
- [?] Wire up event publishing for tenant/subscription lifecycle changes — needs a broker (Q10) and a
      role that can drain an outbox across tenants (Q12); see Q14
- [x] Implement soft-lock on module downgrade (entitlement layer only — **never touch data**) — true by
      construction (guards read the entitlement; nothing deletes); pinned by `soft-lock.e2e.test.ts`: features
      drop, roles kept, menu item locked, re-upgrade instant. Jobs stop via `jobContext()`
- [x] Implement staged tenant lifecycle: `active → suspended → soft_deleted → hard_delete` — states and
      transitions in the Tenant Service (`status_changed_at` starts the grace period); hard delete is the task below
- [x] **Build per-tenant export early** — it is the paid dump feature, the GDPR deletion
      evidence, AND the future dedicated-DB migration script, all in one
      — `exportTenant()` in `@erp/nest-platform`: tables from `tenantTables()` in FK order, one read-only
      snapshot under RLS, NDJSON with a counts + SHA-256 trailer. `GET /export` (tenant-admin),
      `GET /admin/tenants/:id/export` (super-admin). No import side yet; storage is the next task
- [?] Auto-trigger export at soft-delete and email the client the link *(storage, email provider and link lifetime undecided — Q15)*
- [x] Implement hard delete: metadata-driven table enumeration, FK dependency order,
      in a transaction, verifying zero remaining rows before commit
      — `hardDeleteTenant()` + `npm run tenant:hard-delete` (ops, as erp_migrator): soft-deleted only, 30-day
      grace unless --explicit-request, export to file first. Tables commented `erp:retain` go to
      `platform.retained_record` first (migration 0010; only `subscription_change`, assumed until Q8).
      Keycloak group/users not deleted yet (Phase 2)

## Phase 5 — Billing & Payments (2–3 weeks)
- [ ] Integrate payment provider SDK (e.g. Stripe Billing)
- [ ] Build Billing Service: invoice generation, payment status tracking
- [ ] Implement webhook handlers (`invoice.paid`, `payment_failed`, `subscription.updated`)
- [ ] Handle proration on plan changes
- [ ] Build dunning/retry logic for failed payments
- [ ] (Optional) Usage-based/metered billing support

## Phase 6 — ERP Modules: HR first (parallel, ongoing)
- [x] **Define the module plugin contract BEFORE writing HR** — feature/permission
      registration (using the locked naming convention), default system role declaration,
      navigation item declaration with required permissions, route entitlement declaration,
      export hooks, scheduled-job module ownership, migration plug-in points
      — `app/MODULE_CONTRACT.md`: manifest (features, permissions, roles, navigation), schema + RLS rules,
      data access, route guards, export/retention (automatic), jobs via `jobContext()`. Example manifest checked
      against the schema
- [x] Restructure the backend: capability modules, Clean Architecture, Drizzle, architecture tests
      — tenancy / catalog / commerce / access under `services/platform-core/src/modules`; spec
      `docs/superpowers/specs/2026-11-30-backend-clean-architecture-design.md`
- Build **HR module** against that contract, one feature per slice — features `hr.employee`,
  `hr.leave`, `hr.attendance` (Q4); no read-only state (Q2)
  - [x] `hr.employee`: departments (tree), employees (reporting lines), contracts, `/hr/me`, manifest
        — `modules/hr`, migration `hr/0001_employee.sql`; a `PeopleDirectory` port fills `employeeId` /
        `departmentId` so self/department scopes work; writes stay inside the caller's write scope.
        Not done: documents (export cannot carry bytea), scope denials on writes not in `security_event`,
        — portal: Employees and Departments pages in the main app (Freya CRUD); module menu from the manifests via `GET /me/navigation`
  - [x] `hr.leave`: leave requests, approvals, balances
        — migration `hr/0002_leave.sql`; leave types with an annual allowance, Mon–Fri day count, overlap and balance
        refused under a per-employee lock; the direct manager decides without a permission, else `hr.leave.approve`
        over the employee; never one's own. Portal: Leave page. Not done: half days, holidays, carry-over, multi-level chains
  - `hr.attendance` + `hr.planning` — design agreed 2026-12-06:
    `docs/superpowers/specs/2026-12-06-hr-attendance-planning-design.md`. Three steps:
    - [x] Step 1 presence (built 2026-12-06; browser check pending): `hr/0003_attendance.sql` — `hr.settings` (default timezone, require_location),
          employee timezone, clock in/out with timezone + work-date snapshot, IP (gateway) and location,
          corrections by direct manager / `hr.attendance.manage`, portal Attendance page
    - [x] Step 2 planning (built 2026-12-06; browser check pending, add `hr.planning` to a pack): feature `hr.planning`, weekly patterns + day overrides, `department.manager_id`,
          week confirmation per department (manager covers the subtree), lock + manager override
    - [x] Step 3 report (built and browser-checked 2026-12-06): tenant holidays; planned vs worked, lateness, overtime, absence (computed on read)
- [?] Implement HR **relationship-based checks** — approval chains and self-access
      exceptions derived from org structure, NOT expressible as roles
      — self-access, direct manager (leave, attendance) and department manager over the subtree (planning)
      are built; multi-level chains and the stand-in for an absent manager wait on Q16
- [ ] **Payroll deferred** — most locale-specific, largest scope risk for MVP
- [?] Build the **second module** immediately after — this is what proves the plugin
      contract, entitlement checks and pack model actually generalise — waits on Q3 (which module)
- [x] Ensure modules respect tenant isolation and entitlement checks
- [x] Ensure every module's data access goes through the tenant resolution layer
      — `architecture.test.ts` "module contract": every controller of a module with a manifest carries a class-level
      `@RequireFeature` naming its own feature; no `pg` import or `dbOfPool` in module code (tenant transaction only).
      RLS forced on every `tenant_id` table was already checked by the isolation suite

## Phase 7 — Portals (Frontend) (3–4 weeks)

**Subscription front — do these first, in order** (owner, 2026-11-29). Backend is done:
`GET /subscription`, `GET /catalog`, `GET /admin/packs`, `GET|POST|PUT /admin/tenants/:id/subscription`.

Two apps (owner, 2026-11-29), both on the PrimeNG **Freya** template (`freya/` at the repo root,
gitignored, is the untouched reference — copy from it, never import it):
- **subscription app** = the admin portal: staff only (platform roles), client `erp-admin-portal`, :4200
- **main app** = the tenant portal and the ERP itself: tenant users (`tenant_id`), client
  `erp-tenant-portal`, :4201 — "My subscription", users, roles, billing history and the modules

- [x] **Angular workspace** in `app/portals/`: projects `subscription` and `main`, Freya's layout and
      theme in `shared/` used by both (path alias, no library build). Demo pages and images not copied.
      Own `package.json` — not an npm workspace of `app/` (Angular needs a newer TypeScript)
      — both apps build (`npm run build`) and render in the browser; menu per app via `APP_MENU`. Needs Node 20.19+
- [x] **HTTP gateway** in `services/gateway` — every platform-core route needs the signed context,
      so a browser gets `403 CONTEXT_INVALID` today. Mount `TokenVerifier` → `resolveRequest()` →
      sign the envelope → proxy to platform-core. CORS for :4200 and :4201 only.
      Verify with a real token from the local Keycloak (`npm run auth:up`)
      — `src/server.ts` + `src/main.ts`, `npm run gateway` on :8081 (8080 is taken locally). Staff pick a
      tenant with `x-erp-acting-on` (uuid; ignored for tenant tokens); client envelope headers never forwarded;
      401 / 403 unknown tenant / 503. Verified with real tokens (superadmin `/catalog` 200, acme-admin
      `/subscription` reaching platform-core). Not done: rate limiting, cluster deployment manifest
- [x] **SSO login** in both apps — Authorization Code + PKCE against the dev realm clients
      `erp-admin-portal` / `erp-tenant-portal`; bearer token on every gateway call; 401 → re-login
      — `shared/auth/auth.ts` (keycloak-js 26.0.7, tokens in memory, refresh under 30s, 401 → login), staff/tenant
      check per app ("Access denied" otherwise), logout, home page calls `GET /catalog` through the gateway.
      Checked in the browser: superadmin in subscription and acme-admin in main reach the API (200); acme-admin
      refused by subscription; logout clears the session. 401 → re-login not exercised (needs an expired session)
- [x] **Subscription app: Tenant subscription** — open a tenant by id (no tenant list until Q12), show its
      subscription, assign one (POST) or change pack (PUT) from the published versions of `GET /admin/packs`.
      Show the API's 403/409 messages as-is. Super-admin only, matching the backend
      — `/tenant-subscription` in the subscription app; other staff roles see it read-only
- [x] **Subscription app: New tenant** (owner, 2026-11-29) — the signup screen: name, pack, admin email →
      `POST /admin/tenants/provision`. `/new-tenant`; links to Tenant subscription with `?id=`
- [x] **Main app: My subscription** — current pack + version, status, start date, included
      features (`GET /subscription` + `GET /catalog` for names). Read-only: there is no self-service
      change endpoint (super-admin only, Q13). Locked features shown greyed, never hidden
      — `/my-subscription` in the main app; included features come from `GET /entitlement` (`/subscription` does not list them)

- [x] **Main app: Users and Roles** (2026-12-01) — Administration section for `tenant-admin`: add a user (temporary
      password), turn off/on, roles with a scope per role; custom roles editor. See Phase 4 "Tenant user management"
- [x] **Grantable-permissions endpoint** for the Roles editor — today the checkbox list is built from the permissions
      existing roles hold (`/catalog` lists none), so a manifest permission no system role holds cannot be picked
      — `GET /roles/permissions` (tenant-admin): every active catalog permission; the Roles dialog lists those (2026-12-06).
      e2e-tested; browser-checked 2026-12-06 (acme-admin)
- [x] Tenant-user polish left from review (none blocks merge): own status change hidden but no client route guard on
      `/admin/*`; error banner shown together with "No users yet"; scope chip shows the raw value; `apiMessage` lives in
      `pages/hr/hr-api.ts`; 23503 always says "role not found"; `PUT /users/:id/roles` reads all tenant assignments back;
      `READ_ONLY_MIRRORS` does not enforce no-writes; no repository-level tests for `setUserRoles` / disabled grants
      — all eight done 2026-12-06: `/admin/*` guard (tenant-admin → else Access denied), empty row hidden on error, scope
      labels from `SCOPES`, one shared `apiMessage`, 23503 names role or user by constraint, assignments filtered in SQL,
      architecture check that a module never writes its read-only mirror, repository tests. Browser-checked 2026-12-06:
      guard (acme-user → Access denied), labels, banner without the empty row
- [ ] Tenant Portal: signup, billing history (subscription view and user management done)
- [ ] Admin Portal: manage tenants, packs, modules, pricing, support tools

## Phase 8 — Testing & Hardening (2 weeks)
- [ ] End-to-end tests for signup → provisioning → subscription → billing flows
- [ ] Load testing for API Gateway and core services
- [ ] Security review: mTLS between services, secrets audit, dependency scanning
- [ ] Tenant isolation testing (cross-tenant data leakage checks — should already be in CI)
- [ ] **Verify entitlement fails closed**: call a service directly, bypassing the gateway,
      and assert denial
- [ ] **Verify permission enforcement is server-side**: call an endpoint whose menu item is
      hidden and assert denial (the menu is a UX affordance, not a security boundary)
- [ ] Verify two tenants can create identically-named roles with different permission sets
- [ ] Verify custom roles survive a soft-lock/re-upgrade cycle untouched
- [ ] Verify a token carrying both `tenant_id` and a platform role is rejected
- [ ] Verify a newly registered feature is entitled to nobody until assigned to a pack
- [ ] Verify a pack violating feature prerequisites is rejected at creation
- [ ] Verify admin access to tenant data is logged and cannot bypass RLS implicitly
- [ ] **Verify background jobs stop** for a soft-locked module
- [ ] Test full downgrade → re-upgrade cycle, asserting data is intact
- [ ] Test staged deletion: suspend → soft-delete → export generated → hard delete verified
- [ ] GDPR readiness: data export/delete per tenant

## Phase 9 — Launch & Operations
- [ ] Production cutover, DNS/TLS finalization
- [ ] Set up alerting rules (Prometheus Alertmanager)
- [ ] On-call runbook for incident response
- [ ] Post-launch monitoring of billing/provisioning pipelines

---

### Suggested team allocation (if multiple people)
- **Platform/DevOps:** Phase 1, ongoing infra maintenance
- **Identity/Backend:** Phase 2, Phase 3 (data layer), Phase 4
- **Payments/Backend:** Phase 5
- **Frontend (Angular):** Phase 7
- **Module developers:** Phase 6 — HR first, then the second module

### Deferred by design — build only on a real trigger
- **Dedicated-database tier — level "database on the main server" BUILT 2026-12-12** (see CURRENT_STATE,
  "Dedicated-database tenants"). Still deferred: "own Postgres server" and "move an existing shared tenant".
  Triggers: a contract requiring physical isolation, a client
  causing noisy-neighbour problems, an enterprise tier launch, a client that wants its data
  kept apart from other companies' (legacy clients), or a client with a lot of data. Build
  against one real client, not speculatively. The platform admin chooses shared or dedicated
  **when creating the tenant**; the dedicated database is a new one we create, not a client's
  existing database. Work needed: provisioning automation, per-DB migration orchestration,
  migration script for moving an existing shared tenant (reuses the export machinery from
  Phase 4). A tenant with a lot of data needs its own Postgres server, not only its own
  database on the shared server, which still shares its memory and disk (4 GB nodes).
- **In-process entitlement cache** on top of Redis. Trigger: profiling shows the single
  Redis read is a bottleneck.
- **Read-only entitlement state.** Decide in Phase 0 — model it as a third state or skip it.
