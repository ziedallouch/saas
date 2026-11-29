# Backend Clean Architecture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restructure `platform-core` into four capability modules (tenancy, catalog, commerce, access), each
with domain / application / infrastructure / presentation layers. Replace raw SQL with Drizzle. Enforce all of
it with architecture tests. The HTTP API must not change.

**Architecture:** Modules meet only through interfaces in `@erp/contracts`, implemented in-process today
and bound by Nest injection tokens. Application code never sees `pg` or Drizzle: tenant transactions reach it
as an opaque `TxHandle` through a `TenantTx` port, and infrastructure turns that back into a Drizzle database.
Every task leaves `npm test` green. A shrinking "legacy" allowlist lets the no-SQL rule land first and be
satisfied module by module.

**Tech Stack:** NestJS 10.4.22, `pg` 8.13.1, **drizzle-orm 0.36.4** (node-postgres driver),
**dependency-cruiser 16.8.0**, vitest 1.6.1, zod 3.23.8.

**Spec:** `docs/superpowers/specs/2026-11-30-backend-clean-architecture-design.md` (read it first: §4 module
map, §6 cross-module table, §7 SQL allowlist, §8 architecture rules).

## Global Constraints

- **HTTP contract unchanged**: paths, status codes, error `code` and `message` strings, and response field names
  and types. Money stays a **decimal string** (`"9.00"`), never a number. Lists keep their current `ORDER BY`.
- **Existing test assertions unchanged.** Only imports and setup may change. Tests may keep raw SQL (spec §7).
- **Tables stay in schema `platform`**, with no new migrations. Drizzle tables use `pgSchema('platform').table(...)`.
- Every tenant-scoped query runs through `TenantConnectionProvider` (RLS + `set_config('app.tenant_id', …, true)`).
  Global tables (catalog, packs) use the `erp_app` `Pool`. Never add a second pool or `BYPASSRLS`.
- Entitlement and permission cache busts happen **after commit**, never inside the transaction (keep
  `EntitlementCache` semantics).
- **drizzle-orm stays pinned at 0.36.4**: it rethrows the raw `pg` error, so `e.code === '23505'` still works.
  Upgrading past 0.44 wraps errors in `DrizzleQueryError`. Don't upgrade inside this plan.
- **Domain code is plain TypeScript.** No `@nestjs/*`, `drizzle-orm`, `pg`, `ioredis` or `zod`, and only
  type imports from `@erp/contracts`.
- No generic base repository, no CQRS or mapper library, no interface that has only one caller and no boundary.
- **Running tests:** `cd app && npm run db:up` once, then `npx vitest run <path>`. Run the full suite with `npm test`.
  Migrations must be applied (`$env:DATABASE_URL="postgres://erp_migrator@127.0.0.1:55432/erp"; npm run migrate`).

## Review Focus

1. **Response drift through Drizzle mapping**: `price` becoming a number, dates becoming strings, arrays losing
   their order, `null` vs missing fields. *Pinned by:* the existing e2e suites plus Task 4 Step 1 (a `typeof price`
   and an order assertion).
2. **Unique-violation translation**: a duplicate pack code or role name must still answer 409 with the same
   message once the insert goes through Drizzle. *Pinned by:* existing `pack.e2e`/`role.e2e` tests. Re-run them
   after each module task.
3. **Lost row locks**: the `FOR UPDATE` in tenant status change, subscription change, role update/delete and the
   pack `change()` lock must survive as `.for('update')`. *Pinned by:* Task 5 Step 1 (two concurrent status
   transitions → exactly one succeeds).
4. **Fail-closed tenant context**: a request with no tenant and no `actingOnTenantId` must still get
   `403 CONTEXT_INVALID` through the new `TenantTx` adapter. *Pinned by:* Task 1 Step 1.
5. **Atomic tenant creation**: if access's role seeding throws, no tenant row may remain. *Pinned by:* Task 5
   Step 1 (seeding stubbed to throw → tenant count unchanged).

---

## File structure (end state)

```
app/packages/contracts/src/
  index.ts                      + export * from './modules'
  modules/tx.ts                 TxHandle
  modules/catalog.ts            CatalogApi, CATALOG_API, FeatureRef, NavigationItemDef, SystemRoleDef, CatalogModule
  modules/access.ts             AccessApi, ACCESS_API
  modules/commerce.ts           CommerceApi, COMMERCE_API, SubscriptionView
  modules/tenancy.ts            TenancyApi, TENANCY_API, TenantState
  modules/index.ts
app/packages/nest-platform/src/
  tenant-connection.ts          createTenant removed; runForNewTenant added
  scope.ts                      returns a Drizzle SQL fragment (Task 6)
app/services/platform-core/src/
  app.module.ts                 imports the 4 modules + global providers
  shared/errors.ts              apiError, parse, TenantContextErrorFilter (moved)
  shared/platform-role.ts       requirePlatformRole (moved from tenant.service)
  shared/entitlement-cache.ts   (moved)
  shared/tenant-tx.ts           TenantTx port + TENANT_TX token
  shared/infrastructure/tenant-tx.adapter.ts   TenantTx over TenantConnectionProvider
  shared/infrastructure/db.ts   dbOf(tx), Db type
  modules/<m>/{domain,application,infrastructure,presentation}/  +  <m>.module.ts
app/.dependency-cruiser.cjs
app/architecture/architecture.test.ts
app/architecture/no-sql.ts      scanner + LEGACY list (empty at the end)
app/architecture/fixtures/      one violating file per rule
```

---

### Task 1: Foundation: dependencies, shared kernel, TenantTx, architecture tests

**Files:**
- Modify: `app/services/platform-core/package.json` (add `drizzle-orm@0.36.4`), `app/package.json` (devDependency `dependency-cruiser@16.8.0`)
- Create: `src/shared/errors.ts`, `src/shared/platform-role.ts`, `src/shared/entitlement-cache.ts` (move the existing files; delete `src/errors.ts`, `src/entitlement-cache.ts`; take `requirePlatformRole` out of `tenant.service.ts`; update every import)
- Create: `src/shared/tenant-tx.ts`, `src/shared/infrastructure/tenant-tx.adapter.ts`, `src/shared/infrastructure/db.ts`
- Create: `app/packages/contracts/src/modules/{tx,catalog,access,commerce,tenancy,index}.ts`; modify `contracts/src/index.ts`
- Create: `app/.dependency-cruiser.cjs`, `app/architecture/architecture.test.ts`, `app/architecture/no-sql.ts`, `app/architecture/fixtures/*`
- Modify: `app/packages/nest-platform/src/tenant-connection.ts` (add `runForNewTenant`) + a case in `tenant-connection.test.ts`
- Test: `src/shared/infrastructure/tenant-tx.adapter.test.ts`

**Interfaces:**
- Produces:
  - `type TxHandle = { readonly __tx: unique symbol }` (contracts `modules/tx.ts`)
  - `interface TenantTx { run<T>(ctx: ErpContext, fn: (tx: TxHandle) => Promise<T>, opts?: { snapshot?: boolean }): Promise<T>; runForNewTenant<T>(ctx: ErpContext, tenantId: string, fn: (tx: TxHandle) => Promise<T>): Promise<T> }` and `const TENANT_TX = Symbol('TENANT_TX')` (`shared/tenant-tx.ts`). `runForNewTenant` calls a new kernel method `TenantConnectionProvider.runForNewTenant<T>(ctx, tenantId, fn: (db: PoolClient) => Promise<T>)`, added in this task (`transaction(ctx, tenantId, false, fn)`, platform contexts only, otherwise `TenantContextError('only platform users create tenants')`). The old `createTenant` stays until Task 5.
  - `type Db = NodePgDatabase<Record<string, never>>`, `dbOf(tx: TxHandle): Db` (wraps the `PoolClient` in `drizzle(client)`), `dbOfPool(pool: Pool): Db` (`shared/infrastructure/db.ts`)
  - The contracts module interfaces, exactly as written in Tasks 2–5 (declare all four now so the tokens exist; implementations follow)
  - `scanForSql(roots: string[], allow: string[]): { file: string; line: number; text: string }[]` and `export const LEGACY: string[]` (`architecture/no-sql.ts`)

- [ ] **Step 1: Write the failing tests**

`tenant-tx.adapter.test.ts` (uses `@erp/testing` `connect`/`urls`, the same as `tenant-connection.test.ts`):
```ts
it('fails closed with no tenant and no acting-on target', async () => {
  await expect(adapter.run(envelope({ platform: { roles: ['support'] } }), async () => 1))
    .rejects.toBeInstanceOf(TenantContextError);
});
it('hands fn a tx whose queries see only the context tenant', async () => {
  const ids = await adapter.run(tenantCtx(a), async (tx) => (await dbOf(tx).select({ id: tenant.id }).from(tenant)).map((r) => r.id));
  expect(ids).toEqual([a]);
});
```
`architecture.test.ts`:
```ts
it('dependency rules hold', async () => expect(await cruise(['services', 'packages'])).toEqual([]));
it('no raw SQL outside the allowlist', () => expect(scanForSql(['services', 'packages'], [...ALLOW, ...LEGACY])).toEqual([]));
it('each platform table is defined once, by its owner', () => expect(tableOwnershipViolations()).toEqual([]));
it.each(Object.keys(FIXTURES))('rule %s fires on its fixture', async (rule) => expect(await violations(rule, FIXTURES[rule])).not.toEqual([]));
```

- [ ] **Step 2: Run them and check they fail**

Run: `cd app && npx vitest run architecture services/platform-core/src/shared`
Expected: FAIL (modules missing).

- [ ] **Step 3: Implement**

- **dependency-cruiser rules** (spec §8.1), with paths matched on `services/platform-core/src/modules/([^/]+)/`:
  - `domain-pure`: domain may import only `domain/` and `@erp/contracts`, type-only.
  - `application-inward`: application may import only its own domain, application, `@erp/contracts` and `src/shared/*.ts` (not `shared/infrastructure`).
  - `presentation-no-infra`.
  - `no-cross-module`: from `modules/$1` to `modules/(?!$1)`.
  - `orm-in-infra`: `drizzle-orm|pg` only from `infrastructure/`, `shared/infrastructure/`, `packages/nest-platform`, `packages/testing`, `scripts/`, `*.test.ts`.
  - `no-circular`.

  Run it through the `cruise()` API from the test and return the violations.
- **`no-sql.ts`**: flag `.query(` and string or template literals that match `/\b(SELECT|INSERT INTO|UPDATE \w+(\.\w+)? SET|DELETE FROM)\b/`.
  - `ALLOW` is the spec §7 list: `packages/nest-platform/src/{tenant-connection,tenant-export,tenant-hard-delete,tenant-tables}.ts`, `**/*.test.ts`, `**/*.e2e.test.ts`, `packages/testing/**`, `migrations/**`, `scripts/migrate.mjs`, `architecture/fixtures/**`.
  - `LEGACY` starts as every file that matches today: all of `services/platform-core/src/{tenant,catalog,pack,subscription,role,permission}/**`, `security-audit.ts`, `nest-platform/src/scope.ts`.
  - Each later task removes its entries.
- **Table ownership**: regex `\.table\('([a-z_]+)'` over `modules/*/infrastructure/schema.ts`. Fail on duplicates and on a table outside its owner's list, using the spec §4 map as a constant in the test.
- **Fixtures**: one tiny file per rule (e.g. `fixtures/domain-pure/modules/x/domain/bad.ts` importing `@nestjs/common`).
- **Shared moves**: keep exported names identical.
- **The adapter**: `run` calls `TenantConnectionProvider.run(ctx, (c) => fn(c as unknown as TxHandle), opts)`.

- [ ] **Step 4: Run all tests and check they pass**

Run: `cd app && npm test`
Expected: PASS, including the 4 architecture tests and every pre-existing suite.

- [ ] **Step 5: Commit**: `git commit -m "Add the shared kernel, TenantTx port and architecture tests"`

---

### Task 2: catalog module

**Files:**
- Create: `modules/catalog/domain/manifest.ts` (prerequisite rules: missing, deprecated, still-required, **cyclic**. The recursive-CTE cycle check becomes a DFS over the feature graph), `domain/manifest.test.ts`
- Create: `modules/catalog/application/{list-modules,sync-manifest,catalog-api}.ts`, `application/catalog.repository.ts` (port)
- Create: `modules/catalog/infrastructure/{schema,catalog.repository.drizzle}.ts`, `presentation/catalog.controller.ts` (`GET /catalog` only), `catalog.module.ts`
- Modify: `scripts/sync-manifests.ts` (calls `syncManifest` use case with a Drizzle repository on the migrator client), `manifest-sync.test.ts` (imports only)
- Delete: `src/catalog/catalog.service.ts`, `catalog.controller.ts`, `manifest-sync.ts` (`navigation.ts` moves in Task 3; `unassigned` moves in Task 4. Until then they keep their current files and their `LEGACY` entries.)

**Interfaces:**
- Consumes: `Db`, `dbOfPool`, `LEGACY`
- Produces (contracts `modules/catalog.ts`):
```ts
export interface FeatureRef { id: string; code: string; name: string; status: 'active' | 'deprecated'; requires: string[] }
export interface CatalogModule { code: string; name: string; features: Omit<FeatureRef, 'id'>[] }
export interface NavigationItemDef { module: string; moduleLabel: string; code: string; label: string; route: string; permission: string; feature: string }
export interface SystemRoleDef { name: string; permissions: string[] }   // ordered by module, position
export interface CatalogApi {
  modules(): Promise<CatalogModule[]>;
  features(): Promise<FeatureRef[]>;                    // all, ordered by code
  activePermissions(codes: string[]): Promise<string[]>;
  systemRoles(): Promise<SystemRoleDef[]>;
  navigationItems(): Promise<NavigationItemDef[]>;      // ordered by module code, position
}
export const CATALOG_API = Symbol('CATALOG_API');
```
  - `CatalogModule` exports `CATALOG_API`. The advisory lock in sync stays as `sql\`select pg_advisory_xact_lock(hashtext('erp:catalog-sync'))\`` in infrastructure.

- [ ] **Step 1: Write the failing test**: `domain/manifest.test.ts`:
```ts
it('rejects a prerequisite cycle', () =>
  expect(() => checkPrerequisites({ 'a.x': ['a.y'], 'a.y': ['a.x'] }, ACTIVE)).toThrow(/cycl/));
it('rejects a prerequisite on a deprecated feature', () =>
  expect(() => checkPrerequisites({ 'a.x': ['a.old'] }, { 'a.x': 'active', 'a.old': 'deprecated' })).toThrow(/deprecated/));
```
- [ ] **Step 2:** `npx vitest run services/platform-core/src/modules/catalog`. Expected: FAIL.
- [ ] **Step 3: Implement** `checkPrerequisites(graph: Record<string, string[]>, status: Record<string, 'active' | 'deprecated'>): void`, throwing `ManifestError` with the **same messages** `manifest-sync.ts` produces today. Then the repository, use cases, controller and module. Remove catalog files from `LEGACY` except `navigation.ts` and the `unassigned` holder.
- [ ] **Step 4:** `npm test`. Expected: PASS (`catalog.e2e`, `manifest-sync.test`, `packages/testing/catalog.test`, architecture).
- [ ] **Step 5: Commit**: `"Move the catalog into its own module on Drizzle"`

---

### Task 3: access module

**Files:**
- Create: `modules/access/domain/{role,permissions,navigation}.ts` + tests. This covers system-role immutability, the effective scope rule (highest of self < department < tenant per permission), and menu composition (absent / locked / available) moved from `navigation.ts` as a pure function.
- Create: `application/{roles,caller-permissions,navigation,record-denial,on-tenant-created}.ts`, ports `role.repository.ts`
- Create: `infrastructure/{schema,role.repository.drizzle,access-api}.ts`, `presentation/{role,permission,navigation}.controller.ts`, `access.module.ts`
- Delete: `src/role/*`, `src/permission/*`, `src/catalog/navigation.ts`, `src/security-audit.ts` (keep the e2e tests and update their imports)

**Interfaces:**
- Consumes: `CatalogApi.activePermissions`, `.systemRoles`, `.navigationItems`; `TenantTx`; `EntitlementCache.bustPermissions`
- Produces (contracts `modules/access.ts`):
```ts
export interface AccessApi { onTenantCreated(tenantId: string, tx: TxHandle): Promise<void> }
export const ACCESS_API = Symbol('ACCESS_API');
```
  - `AccessModule` also provides `ACCESS_AUDIT` (the `record-denial` use case: inserts into `security_event` with `tenant_id = sql\`current_setting('app.tenant_id')::uuid\``).
  - Domain: `composeMenu(items: NavigationItemDef[], features: string[], permissions: string[]): Navigation`; `effectiveScopes(rows: { permission: string; scope: Scope }[]): UserPermissions`.

- [ ] **Step 1: Write the failing tests**
```ts
it('omits items without permission and locks items without entitlement', () => {
  expect(composeMenu([item('hr', 'hr.employee', 'hr.employee.read')], [], ['hr.employee.read']).modules[0].status).toBe('locked');
  expect(composeMenu([item('hr', 'hr.employee', 'hr.employee.read')], ['hr.employee'], []).modules).toEqual([]);
});
it('keeps the widest scope per permission', () =>
  expect(effectiveScopes([{ permission: 'p.a.b', scope: 'self' }, { permission: 'p.a.b', scope: 'tenant' }]).scopes['p.a.b']).toBe('tenant'));
it('onTenantCreated copies every system role with its permissions on the given tx', async () => { /* stub CatalogApi.systemRoles → 2 roles; runForNewTenant; expect role + role_permission rows */ });
```
- [ ] **Step 2:** `npx vitest run services/platform-core/src/modules/access`. Expected: FAIL.
- [ ] **Step 3: Implement**
  - Keep these messages verbatim: `requires tenant-admin`, `a role with this name already exists`, `role not found`, `system roles cannot be changed`, `unknown or deprecated permissions: …`, `the tenant menu needs a tenant context`.
  - `lockCustom` uses `.for('update')`.
  - Remove the access files from `LEGACY`.
- [ ] **Step 4:** `npm test`. Expected: PASS (`role.e2e`, `permission.e2e`, `navigation.e2e`, `security-audit.e2e`, architecture).
- [ ] **Step 5: Commit**: `"Move roles, permissions and the menu into the access module"`

---

### Task 4: commerce module

**Files:**
- Create: `modules/commerce/domain/{pack,subscription,prorate}.ts` + tests. `prorate.ts` and `prorate.test.ts` move here unchanged. `pack.ts` holds the publish preconditions, one-draft rule, sellable (latest published), "removal needs super-admin" and the prerequisite check against `FeatureRef[]`. `subscription.ts` holds the period length from billing cycle and the currency/cycle change rule.
- Create: `application/{packs,subscriptions,entitlement,unassigned-features,commerce-api}.ts`, ports `pack.repository.ts`, `subscription.repository.ts`
- Create: `infrastructure/{schema,pack.repository.drizzle,subscription.repository.drizzle}.ts`, `presentation/{pack,subscription,unassigned}.controller.ts`, `commerce.module.ts`
- Delete: `src/pack/*`, `src/subscription/*` (except moved tests), `CatalogService.unassigned` and the `admin/catalog/unassigned-features` route from catalog

**Interfaces:**
- Consumes: `CatalogApi.features()` (id↔code mapping; pack composition and entitlement never join `platform.feature`), `TenancyApi.state(tx)` (declared in Task 1; until Task 5, commerce binds a temporary in-module adapter reading `platform.tenant`, listed in `LEGACY`), `TenantTx`, `EntitlementCache.bust`
- Produces (contracts `modules/commerce.ts`):
```ts
export interface SubscriptionView {
  id: string; status: string;
  pack: { code: string; version: number; versionId: string; price: string; currency: string; billingCycle: string };
  currentPeriodStart: Date; currentPeriodEnd: Date;
}
export interface CommerceApi { subscribe(ctx: ErpContext, packVersionId: string): Promise<SubscriptionView> }
export const COMMERCE_API = Symbol('COMMERCE_API');
```
  - `PackChangeAudit` is still written in the same transaction as each pack write, with the target row locked first (`.for('update')`).
  - `price` is selected as `sql<string>\`${packVersion.price}::text\``. Interval arithmetic stays in SQL: `sql\`now() + ${'1 month'}::interval\``.

- [ ] **Step 1: Write the failing tests**
```ts
// domain/pack.test.ts
it('refuses to publish without a price', () => expect(() => assertPublishable({ price: null, features: ['a.b'] }, FEATURES)).toThrow('a version needs a price before it is published'));
it('lists missing prerequisites', () => expect(unmetPrerequisites(['hr.payroll'], FEATURES)).toEqual(['hr.payroll requires hr.employee']));
// pack.e2e.test.ts: new case (Review Focus 1)
it('keeps price a decimal string and features ordered', async () => {
  const p = (await call('GET', '/admin/packs', platform(['support']))).body.find((x: any) => x.code === code);
  expect(typeof p.versions[0].price).toBe('string');
  expect(p.versions[0].features).toEqual([...p.versions[0].features].sort());
});
```
- [ ] **Step 2:** `npx vitest run services/platform-core/src/modules/commerce services/platform-core/src/pack`. Expected: FAIL.
- [ ] **Step 3: Implement**. Messages stay verbatim (copy them from `pack.service.ts` / `subscription.service.ts`). Remove the commerce files from `LEGACY`.
- [ ] **Step 4:** `npm test`. Expected: PASS (`pack.e2e`, `subscription.e2e`, `soft-lock.e2e`, `catalog.e2e` (unassigned), `entitlement-cache.e2e`, architecture).
- [ ] **Step 5: Commit**: `"Move packs and subscriptions into the commerce module"`

---

### Task 5: tenancy module, and createTenant out of the kernel

**Files:**
- Modify: `packages/nest-platform/src/tenant-connection.ts`. Remove `createTenant` (`runForNewTenant` exists since Task 1). Move its unit test cases to `runForNewTenant`, plus a seeded-roles check through tenancy's use case.
- Create: `modules/tenancy/domain/lifecycle.ts` (TRANSITIONS, `rolesFor`) + test
- Create: `application/{tenants,create-tenant,provisioning,export,tenancy-api}.ts`, ports `tenant.repository.ts`, `identity-provider.ts` (interface over today's `KeycloakAdmin`)
- Create: `infrastructure/{schema,tenant.repository.drizzle,keycloak-admin}.ts` (moved), `presentation/{tenant,export}.controller.ts` (`adminFor` moves here), `tenancy.module.ts`
- Modify: `scripts/hard-delete-tenant.ts`, `scripts/call.ts` imports. Remove commerce's temporary tenant-state adapter.
- Delete: `src/tenant/*`, `src/export/*` (tests kept, imports updated)

**Interfaces:**
- Consumes: `AccessApi.onTenantCreated`, `CommerceApi.subscribe`, `TenantTx.runForNewTenant`
- Produces (contracts `modules/tenancy.ts`):
```ts
export interface TenantState { status: TenantStatus; isolationMode: 'shared' | 'dedicated' }
export interface TenancyApi { state(tx: TxHandle): Promise<TenantState | null> }   // the RLS-visible tenant
export const TENANCY_API = Symbol('TENANCY_API');
```
  - `createTenant` use case: `tx.runForNewTenant(ctx, id, async (t) => { await repo.insert(t, id, name); await access.onTenantCreated(id, t); })`

- [ ] **Step 1: Write the failing tests**
```ts
it('allows only listed lifecycle transitions', () => { expect(canTransition('active', 'soft_deleted')).toBe(false); expect(canTransition('suspended', 'soft_deleted')).toBe(true); });
// tenant.e2e.test.ts: Review Focus 3
it('two concurrent status changes: exactly one wins', async () => {
  const r = await Promise.all([setStatus(id, 'suspended'), setStatus(id, 'suspended')]);
  expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
});
// create-tenant.test.ts: Review Focus 5
it('leaves no tenant when role seeding fails', async () => {
  const before = await countTenants();
  await expect(createTenantWith({ onTenantCreated: async () => { throw new Error('boom'); } })).rejects.toThrow('boom');
  expect(await countTenants()).toBe(before);
});
```
- [ ] **Step 2:** `npx vitest run services/platform-core/src/modules/tenancy packages/nest-platform`. Expected: FAIL.
- [ ] **Step 3: Implement**
  - Provisioning keeps its three steps, its step-failure messages and its 503 when Keycloak is unconfigured.
  - Export keeps streaming through `exportTenant(TenantConnectionProvider, …)` in the kernel.
  - Remove the tenancy files from `LEGACY`.
- [ ] **Step 4:** `npm test`. Expected: PASS (`tenant.e2e`, `provisioning.e2e`, `export.e2e`, `tenant-connection.test`, `tenant-hard-delete.test`, the `packages/testing` isolation suite, architecture).
- [ ] **Step 5: Commit**: `"Move tenants, provisioning and export into the tenancy module"`

---

### Task 6: scopeFilter as a Drizzle fragment

**Files:**
- Modify: `packages/nest-platform/src/scope.ts`, `scope.test.ts` (the assertions about which rows are visible stay the same; only the call shape changes), `packages/nest-platform/package.json` (add `drizzle-orm@0.36.4`)
- Modify: `app/MODULE_CONTRACT.md` "data access" example

**Interfaces:**
- Produces:
```ts
export interface ScopeTarget { employee: AnyPgColumn; department: AnyPgColumn; departments: { table: PgTable; id: AnyPgColumn; parent: AnyPgColumn } }
export function scopeFilter(ctx: ErpContext, permission: string, t: ScopeTarget): SQL;   // sql`false` | sql`true` | predicate
```
  - Identifiers come from Drizzle column objects, so the `IDENT` regex check is deleted. The recursive department walk stays a `sql` fragment (UNION, not UNION ALL).

- [ ] **Step 1:** Update `scope.test.ts` to build a Drizzle `select().from(records).where(and(eq(records.year, 2026), scopeFilter(ctx, perm, target)))`, keeping every existing visibility assertion. It fails to compile against the old API.
- [ ] **Step 2:** `npx vitest run packages/nest-platform/src/scope.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Remove `scope.ts` from `LEGACY` (the `sql` template is allowed in nest-platform: add `scope.ts` to `ALLOW` with a comment explaining why).
- [ ] **Step 4:** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `"Return a Drizzle fragment from scopeFilter"`

---

### Task 7: Close-out: empty legacy list, docs, end-to-end check

**Files:**
- Modify: `architecture/no-sql.ts` (`LEGACY = []`) and add a test `it('the legacy list is empty', () => expect(LEGACY).toEqual([]))`
- Modify: `app/README.md` (layout table: modules, layers, `npm test` runs the architecture tests), `app/MODULE_CONTRACT.md` (a module = folder under `modules/` with the four layers; public interface in `@erp/contracts`; Drizzle tables in `infrastructure/schema.ts`; raw SQL only per the allowlist), `docs/CURRENT_STATE.md` (dated update), `planning/Task_Plan.md` (a ticked line under Phase 6 before HR: "Restructure the backend: capability modules, Clean Architecture, Drizzle, architecture tests")
- Delete: any empty legacy folders under `src/`

- [ ] **Step 1:** Set `LEGACY = []`, add the test, and run `npx vitest run architecture`. Expected: PASS. If it fails, a file was missed: migrate it, don't re-add it.
- [ ] **Step 2:** `npm test`. Expected: PASS, with the same number of pre-existing test cases as before Task 1 (compare counts).
- [ ] **Step 3:** `cd portals && npm run build`. Expected: both apps build.
- [ ] **Step 4:** With `npm run dev` and `npm run gateway` running from this branch, sign in to the subscription app. Check that `/packs` and `/tenant-subscription` load data and that a feature save answers as before. Check the main app's `/my-subscription` too.
- [ ] **Step 5:** Update the docs listed above, re-read them against the tree, and commit: `"Document the modular backend and close out the restructure"`
