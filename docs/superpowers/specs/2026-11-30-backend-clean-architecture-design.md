# Backend architecture: Clean Architecture, capability modules, Drizzle

**Date:** 2026-11-30 · **Status:** approved by the owner, 2026-11-30
**Scope:** `app/services/platform-core` and `app/packages/nest-platform`. Must be done before the HR module (Phase 6).

## 1. Intent

The owner wants the backend restructured **before HR is built on top of it**. Three reasons:

- **Clean Architecture with SOLID**, so business rules don't depend on Nest, Postgres or Keycloak.
- **Modules that can become microservices one day.** Every module should be extractable as its own service
  without rewriting it.
- **Rules enforced by tests, not by convention.** An architecture test must fail the build when a layer
  or module boundary is crossed. There must be no hand-written SQL in application code.

Success: HR can be written in the same shape from day one, and pulling a module out into a service later is
mechanical work — swapping an in-process adapter for an HTTP one — not archaeology.

## 2. Goals, non-goals, anti-goals

**Goals**
- Split platform-core into four **capability modules**: `tenancy`, `catalog`, `commerce`, `access` (§4).
- Four layers inside each module: domain, application, infrastructure, presentation (§5).
- A module never touches another module's tables or imports its internals. It calls that module's public
  interface, which is in-process for now (§6).
- Replace every raw SQL query string with **Drizzle** (§7).
- Add **architecture tests** to `npm test` (§8).
- Update `app/MODULE_CONTRACT.md` so HR is built in this shape.

**Non-goals (owner, 2026-11-30)**
- **Tables stay where they are**: schema `platform`, no renames, no migrations moving them.
- No real microservice split, no broker, no outbox (Q10 is still open).
- **No change to the HTTP API.** Paths, request and response bodies, status codes and error messages all
  stay identical. The portals must not notice.
- The gateway (`services/gateway`) keeps its current structure. It has no SQL; only the no-SQL rule applies
  to it.

**Anti-goals** (failure even if it "works")
- **Weakening tenant isolation.** RLS, `SET LOCAL` per transaction, the admin access log and fail-closed
  behaviour must stay exactly as they are. `erp_app` must keep `rolbypassrls = f`.
- **Ceremony without a rule behind it**: generic base repositories, a CQRS bus library, mapper libraries,
  an interface for every class. Add a layer or port only where a rule or a module boundary needs it.
- **Tests weakened to make the refactor pass.** Existing assertions stay as they are; only imports and
  setup may change.

## 3. Approaches considered

**Data access** (owner picked **Drizzle**):

| | Trade-off |
|---|---|
| **Drizzle** ✓ | Typed query builder, no code generation. Runs on the existing `pg` `PoolClient` inside the RLS transaction. Our SQL migrations stay. |
| MikroORM | Full ORM with a unit of work, a good Clean-Architecture fit. Heavier, and its tenant-context hooks need care. |
| Prisma | Its own migration engine clashes with SQL migrations and RLS policies. Awkward transactions under PgBouncer transaction mode. |

**Module boundaries** (owner picked **B**):

| | Trade-off |
|---|---|
| A. One module per entity (today: tenant, catalog, pack, subscription, role, permission) | Chatty, many cross-module joins. Every future service would be too small to stand alone. |
| **B. Business capabilities** ✓ | Each module owns its data and its decisions, and each would make a sensible service. |
| C. Two blocks (platform / business) | Too coarse to extract or split between teams. |

The reasoning behind B: pack and subscription cannot be separated (a subscription pins a pack version,
proration needs its price, entitlement is that version's features). Roles, permissions and system role
templates always change together. The catalog is written only at deploy time and read by everyone.
Billing will be its own module later: it wraps an external provider, changes on its own rhythm, and only
needs to react to subscription events.

## 4. Module map

Tables stay in `platform`, but each table has exactly **one owning module**. Only the owner's
infrastructure may define a Drizzle table for it, read it or write it.

| Module | Owns (tables) | Code today |
|---|---|---|
| **tenancy** | `tenant`, `admin_access_log`, `retained_record` | `tenant/*` (tenant, provisioning, keycloak-admin), `export/*`, `scripts/hard-delete-tenant.ts`, `scripts/call.ts` tenant bits |
| **catalog** | `module`, `feature`, `feature_prerequisite`, `permission`, `navigation_item`, `system_role` | `catalog/catalog.service.ts`, `catalog/manifest-sync.ts`, `scripts/sync-manifests.ts` |
| **commerce** | `pack`, `pack_version`, `pack_feature`, `pack_change_audit`, `subscription`, `subscription_change` | `pack/*`, `subscription/*` (incl. `prorate.ts`, entitlement), `GET /admin/catalog/unassigned-features` (needs pack data, so commerce owns it and asks catalog for active features) |
| **access** | `role`, `role_permission`, `user_role`, `security_event` | `role/*`, `permission/*`, `security-audit.ts`, `catalog/navigation.ts` (the menu is entitlement ∩ permissions — "what may this user see" is access's question) |

**Shared kernel** (`src/shared/`, no business rules): `apiError`/`parse`/error filter, `requirePlatformRole`,
the entitlement-cache bust (`EntitlementCache`), env/config. `@erp/contracts` stays the published language:
context envelope, DTO types, and the module interfaces (§6). `@erp/nest-platform` stays the platform
kernel: context middleware, guards, `TenantConnectionProvider`, export and hard-delete engines.

**Future modules** take the same shape: `billing`, `notification`, `hr` and the second ERP module.

## 5. Inside a module

```
services/platform-core/src/modules/<module>/
  domain/          entities, value objects, rules, domain errors. Plain TypeScript, imports nothing outside domain/ (and type-only from @erp/contracts)
  application/     one use case per class or function; ports (interfaces) for repositories and other modules
  infrastructure/  Drizzle tables + repositories, Keycloak adapter, in-process adapters of other modules' interfaces
  presentation/    Nest controllers: zod validation → use case → response. No logic, no infrastructure imports
  <module>.module.ts   Nest module: wires ports to adapters (DIP via injection tokens), exports only its public interface
```

`AppModule` imports the four Nest modules and keeps the global wiring (pool, Redis, middleware, filter).

Domain rules that move out of the services today into `domain/`:

- **commerce:** proration, publish preconditions (price, at least one feature, no deprecated feature,
  prerequisites met), "removing a feature needs super-admin", one draft per pack, `sellable` (latest
  published version), the monthly↔yearly change rule.
- **tenancy:** lifecycle transitions (`active → suspended → soft_deleted`), grace-period rules.
- **access:** role name and permission validity, system-role immutability.
- **catalog:** manifest validation (missing, deprecated, still-required and cyclic prerequisites).

Use cases may be thin when there is no rule (catalog reads). That is fine: the layer exists for the
boundary, not to add code.

## 6. Between modules

- Each module's public interface is a TypeScript interface in `@erp/contracts`
  (`contracts/src/modules/<module>.ts`) plus a Nest injection token. Other modules depend on the
  interface only, never on the module's folder.
- **Today:** the owning module's Nest module exports an in-process implementation.
  **Later:** an HTTP client implementing the same interface replaces it, and callers don't change.
- Cross-module calls that exist today and get an interface:

| Caller → owner | What |
|---|---|
| tenancy → commerce | provisioning assigns the first subscription |
| tenancy → access | default roles copied into a new tenant (today inside `TenantConnectionProvider.createTenant`) |
| access → catalog | system role templates, the registered permissions, navigation items |
| commerce → catalog | active features and their prerequisites, for pack composition and publishing |
| commerce → tenancy | the tenant's status and isolation mode, on the open transaction: subscribing needs an active tenant, and the entitlement carries both *(added while planning, 2026-11-30)* |
| tenancy, commerce, access → shared | entitlement cache bust |

- **Atomic tenant creation stays atomic (my call):** tenant creation and role seeding run in one
  transaction today, and that guarantee must not be lost. Access's role-seeding port takes the open
  transaction from `TenantConnectionProvider`, so it stays one transaction in-process. When access becomes a
  service, this turns into a `tenant.created` event handled by access (outbox, after Q10). The
  interface is named for that future (`onTenantCreated(tenantId, tx)`).
  `tx` is an **opaque branded type** in `@erp/contracts` (`type TxHandle = { readonly __tx: unique symbol }`),
  so contracts never depends on `pg` or Drizzle *(my call)*. Access's infrastructure casts it back to its
  Drizzle transaction. Access gets the role templates from catalog's interface first: `system_role` is a
  global table, so that read doesn't need the tenant transaction. It then inserts the roles on `tx`.
- **The table above is the complete list of cross-module calls**, and dependency-cruiser is given only
  these allowed edges. access → commerce is not on it: the menu reads entitlement from the context
  envelope (`navigation.ts`), not from commerce.
- **Provisioning stays a three-step orchestration** with no shared transaction, exactly as now. Its retry
  semantics are unchanged.

## 7. Data access with Drizzle

- `drizzle-orm` with the `node-postgres` driver. Every query runs on the `PoolClient` that
  `TenantConnectionProvider.run()` hands out (`drizzle(client, { schema })`), so RLS and `SET LOCAL` apply
  exactly as today. Global tables (catalog, packs) use the `erp_app` pool, as today.
- **Table definitions** live in each module's `infrastructure/schema.ts`, describing the existing tables
  in schema `platform`. `drizzle-kit pull` may bootstrap them. **drizzle-kit does not generate or run
  migrations**: `migrations/*.sql` and `scripts/migrate.mjs` stay the only migration path (RLS policies,
  grants and comments are SQL by nature).
- **Raw SQL is allowed only here** (the allowlist the architecture test enforces):
  - `nest-platform/src/tenant-connection.ts`: `BEGIN …`, `set_config('app.tenant_id', …, true)`,
    the admin-access-log insert.
  - `nest-platform/src/tenant-export.ts` and `tenant-hard-delete.ts`: reading `pg_catalog` for tables
    and FK order.
  - `nest-platform/src/tenant-tables.ts`: the `pg_catalog` read behind export and hard delete.
  - `migrations/` and `scripts/migrate.mjs`.
  - **Tests** (`*.test.ts`, `*.e2e.test.ts`, `packages/testing/`). *(my call)* They check the real database
    state, RLS included, and seed fixtures with SQL. Rewriting about 85 calls would change their assertions,
    which §2 forbids. They are verification, not application code. HR's new tests should still prefer the
    API, falling back to SQL only to observe the database.
  - Inside Drizzle, the `sql` template only for what the builder cannot express (e.g. `price::text` to keep
    money as a decimal string, `now()`), and only in `infrastructure/`.
- Money stays a decimal string end to end. It never passes through a float.
- **`createTenant` moves out of the kernel into tenancy** *(my call)*. `@erp/nest-platform` cannot import
  platform-core modules, so the kernel keeps only `run()` and the transaction. To support that it gains a
  narrow `runForNewTenant(ctx, tenantId, fn)`: the same transaction, with no "tenant exists" check.
  Tenancy's use case inserts the tenant through its repository and calls access's `onTenantCreated` on that
  transaction (§6). The kernel's unit tests move with it.
- **`admin_access_log` is the one exception to table ownership** *(my call)*. Tenancy owns the table, but
  the kernel writes it in autocommit before any tenant work, because it is the security boundary and has to
  happen before anything in a module runs. It stays raw SQL in `tenant-connection.ts` (on the allowlist).
  Tenancy owns reading it.
- **`scopeFilter()` returns a Drizzle `sql` fragment** *(my call)*, instead of SQL text and placeholder
  numbers. Nothing calls it yet outside its own test, and HR is its first user, so this is the moment to
  change its API.

## 8. Architecture tests

These run under `npm test` (vitest), so CI and local runs both enforce them.

1. **Dependency rules, via dependency-cruiser** (`app/.dependency-cruiser.cjs`, run from a vitest test
   through its API):
   - `domain/` imports nothing outside its own `domain/` except type-only `@erp/contracts`.
     No `@nestjs/*`, `drizzle-orm`, `pg`, `ioredis` or `zod`.
   - `application/` imports only its own `domain/`, its own ports, `@erp/contracts` and `shared/` types.
   - `presentation/` never imports `infrastructure/`.
   - `modules/X/**` never imports `modules/Y/**` (Y ≠ X). Cross-module goes through `@erp/contracts`.
   - `drizzle-orm` and `pg` are imported only in `infrastructure/`, `@erp/nest-platform` and `scripts/`.
   - No circular dependencies.
2. **No-SQL scan:** a test fails on `.query(` or SQL keywords in string literals (`SELECT`, `INSERT`,
   `UPDATE`, `DELETE FROM`) in any `.ts` file under `services/` and `packages/`, except the allowlist in §7.
3. **Table ownership:** each Drizzle `pgTable('<name>')` is defined at most once across all modules, and
   only under the owning module from §4.

Each rule gets a short proof that it fires (a fixture that violates it), so a rule that silently matches
nothing is caught.

## 9. Verification

- Every existing unit and e2e test passes. Assertions unchanged; imports and setup may change.
- `packages/testing` isolation suite passes (cross-tenant reads denied).
- Architecture tests pass, and each fails on its violation fixture.
- Both portals build, and the subscription app's Packs and Tenant subscription pages still work against
  the local stack. The HTTP contract is unchanged.
- `app/README.md`, `app/MODULE_CONTRACT.md` and `docs/CURRENT_STATE.md` describe the new layout.

## 10. Left to the builder

- The order of the migration: one module at a time is expected, catalog first since others depend on it,
  with tests green after each.
- Use case granularity (class vs function), file names, how DTOs map from domain objects.
- Whether `scripts/` (sync-manifests, hard-delete, call) call use cases directly or keep their thin wrappers,
  provided they stop issuing raw SQL outside the allowlist.
- Exact dependency-cruiser and no-SQL regexes, as long as each rule has its violation fixture.
