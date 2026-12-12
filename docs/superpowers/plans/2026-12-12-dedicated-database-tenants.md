# Dedicated-Database Tenants Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** When a super-admin creates a tenant they choose **Shared** or **Dedicated**. A
dedicated tenant's data lives in its own new database, `erp_t_<uuid without dashes>`, on the
same Postgres server.

**Architecture:**
- The tenant record (shared database) stores the location of the tenant's database:
  `db_server`, `db_name`.
- `TenantConnectionProvider.run` looks that location up (cached) and routes to a per-database
  pool.
- A new `runCentral` keeps the tenant row and subscription on the shared database.
- A provisioning command, run with the migrator's credentials, creates and fills each new
  database. `migrate` and `catalog:sync` loop over every dedicated database.

**Tech Stack:** NestJS, `pg`, drizzle, Postgres 17 with FORCE RLS, vitest, vite-node scripts,
Angular + PrimeNG (subscription portal), CNPG Pooler (PgBouncer).

**Spec:** `docs/superpowers/specs/2026-12-12-dedicated-database-tenants-design.md`

## Global Constraints

**Database roles and access**
- `erp_app` never gets owner rights, `CREATEDB` or `BYPASSRLS`. The API process never connects
  as `erp_migrator`. Database creation happens only in the provisioning command.
- Every dedicated database gets the full schema (every file in `app/migrations/*`), the same
  roles and grants as `dev/initdb/01-roles.sql`, and `FORCE ROW LEVEL SECURITY`.
- Database name: `erp_t_` + the tenant uuid without dashes. Only server key: `main`.

**Where rows live**
- Central rows stay in the shared database only:
  - `platform.tenant` (authoritative), `tenant_directory`;
  - `subscription`, `subscription_change`;
  - `admin_access_log`, `retained_record`.
- Tenant rows live only in the tenant's database:
  - `hr.*`, `workflow.*`;
  - `platform.role`, `role_permission`, `user_role`, `tenant_user`, `security_event`.
- The dedicated database's copy of its `platform.tenant` row exists for foreign keys only. It
  is never read for status or name.

**Tenant status and cross-database writes**
- New tenant status `provisioning`. A dedicated tenant is created in it and set to `active`
  only by the provisioning command. No API transition goes into or out of it.
- Writes that touch both databases: central first, then the tenant database, and the tenant
  write is idempotent.

**Connections**
- App pool per dedicated database: `max: 5`, with `idleTimeoutMillis` set.
- `SET LOCAL` / `set_config(..., true)` only, never a plain `SET` (PgBouncer runs in
  transaction mode).
- The nested-checkout guard (`assertNoOpenTenantTx`) must still fire across pools.

**Commands and limits**
- `migrate` failure on any database: non-zero exit naming the database. Re-run skips what is
  applied.
- Hard delete of a dedicated tenant: refused with "not supported for dedicated tenants yet".
- The connection URL for a dedicated database is the server's base URL with the database name
  replaced. No credentials are stored in the database.

**Project rules**
- Never commit secrets. Ask before anything destructive.
- Keep `docs/CURRENT_STATE.md` accurate.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Status API.** `PUT /admin/tenants/:id/status` with `{status:'provisioning'}`, or any
   change on a `provisioning` tenant, must answer 409 and not change the tenant. The zod enum
   now admits the value. Test: Task 1.
2. **`catalog:sync` system-role top-up.** It must not insert a dedicated tenant's roles into
   the shared database. The FK to the shared `platform.tenant` row would let that succeed
   silently. Test: Task 5.
3. **Admin access log.** An admin reading a dedicated tenant must still be logged in the
   shared `admin_access_log`, even when the work then fails. Test: Task 3.
4. **Provisioning twice.** Running the provisioning command twice, or after a crash midway,
   must finish with one database, one tenant-row copy, the default roles once each, and status
   `active`. Test: Task 4.
5. **Stale bootstrap envelope.** A dedicated tenant reached with the gateway's bootstrap
   envelope (`isolationMode: 'shared'` hard-coded in `gateway/src/entitlement.ts:81`) must
   still be routed to its own database, because the provider ignores the envelope's mode.
   Test: Task 3.

---

### Task 1: Schema, status and dev role

**Files:**
- Create: `app/migrations/platform/0014_dedicated_tenant.sql`
- Modify:
  - `app/packages/contracts/src/index.ts:19` (TenantStatus)
  - `app/services/platform-core/src/modules/tenancy/domain/lifecycle.ts`
  - `app/services/platform-core/src/modules/tenancy/infrastructure/schema.ts`
  - `app/dev/initdb/01-roles.sql`
  - `app/services/platform-core/src/modules/tenancy/infrastructure/tenant-directory.drizzle.ts`
    (expose the new columns)
- Test: `app/services/platform-core/src/tenant/tenant.e2e.test.ts`, and a lifecycle unit test
  next to `lifecycle.ts`.

**Interfaces:**
- Produces:
  - `TenantStatus = 'active' | 'suspended' | 'soft_deleted' | 'provisioning'`
  - columns `platform.tenant.db_server text NULL` and `db_name text NULL`
  - `tenant_directory` columns `isolation_mode`, `db_server`, `db_name`
  - `DirectoryEntry` (the type `DrizzleTenantDirectory.list()` returns) gains
    `isolationMode`, `dbServer`, `dbName`

- [x] **Step 1: Write the failing tests**
  - Lifecycle unit test:
    - `canTransition('provisioning', x)` is false for every x;
    - `canTransition(x, 'provisioning')` is false for every x.
  - e2e, in `tenant.e2e.test.ts`:
    - `PUT /admin/tenants/:id/status {status:'provisioning'}` on an active tenant returns
      409, and the status stays `active`;
    - inserting a tenant with `isolation_mode='dedicated'` and `db_name` NULL is rejected by
      the CHECK;
    - a tenant inserted with `isolation_mode='dedicated', db_server='main', db_name='erp_t_x'`
      appears in `tenant_directory` with the same three values.
- [x] **Step 2: Run them and see them fail**
  - Run: `npx vitest run src/tenant/tenant.e2e.test.ts src/modules/tenancy` (from
    `app/services/platform-core`).
  - Expected: FAIL. `provisioning` is not in the enum, and the columns are missing.
- [x] **Step 3: Write migration 0014**
  - Add `db_server` and `db_name` with
    `CHECK ((isolation_mode = 'shared') = (db_server IS NULL AND db_name IS NULL))`.
  - Add `UNIQUE (db_name)`.
  - Widen the status CHECK to include `'provisioning'`.
  - Add the three columns to `tenant_directory`.
  - Replace `platform.sync_tenant_directory()` so it copies them. Existing rows keep `shared`
    and NULLs.
- [x] **Step 4: Update the code and the dev role**
  - Add `provisioning: []` to `TRANSITIONS`.
  - Add the drizzle columns.
  - Add `CREATEDB` to `erp_migrator` in `01-roles.sql`, and run
    `docker exec <postgres container> psql -U postgres -c "ALTER ROLE erp_migrator CREATEDB"`
    once on the dev database.
  - Run `npm run migrate` (from `app/`).
- [x] **Step 5: Run the tests and see them pass, then run `npm test` (from `app/`)**
  - Expected: all green.
- [x] **Step 6: Commit**
  - Message: `feat(tenancy): tenant database location columns and provisioning status`

### Task 2: Shared migration runner and database location helpers

**Files:**
- Create:
  - `app/scripts/lib/migrate-db.mjs`
  - `app/packages/nest-platform/src/tenant-location.ts`
  - `app/packages/nest-platform/src/tenant-location.test.ts`
- Modify:
  - `app/scripts/migrate.mjs`, which now imports `migrateDatabase` and keeps its CLI and
    behaviour
  - `app/packages/nest-platform/src/index.ts` (exports)

**Interfaces:**
- Produces:
  - `migrateDatabase(client: pg.Client, schemas?: string[]): Promise<void>`: the existing loop
    in `migrate.mjs`, moved. It throws `` `${db}: ${schema}/${file}: ${message}` ``, where
    `db` is `current_database()`.
  - `dbNameFor(tenantId: string): string`: returns `'erp_t_' + tenantId.replaceAll('-', '')`.
  - `databaseUrl(baseUrl: string, dbName: string): string`: the same URL with the path
    replaced.
  - `interface TenantLocation { mode: 'shared' | 'dedicated'; server: string | null; dbName: string | null }`

- [x] **Step 1: Write the failing test** in `tenant-location.test.ts`:

  ```ts
  expect(dbNameFor('8f0e2a1c-0000-4000-8000-000000000001')).toBe('erp_t_8f0e2a1c000040008000000000000001');
  expect(databaseUrl('postgres://erp_app:pw@127.0.0.1:55432/erp?sslmode=disable', 'erp_t_ab'))
    .toBe('postgres://erp_app:pw@127.0.0.1:55432/erp_t_ab?sslmode=disable');
  ```

- [x] **Step 2: Run it and see it fail**
  - Run: `npx vitest run packages/nest-platform/src/tenant-location.test.ts` (from `app/`).
  - Expected: FAIL, module not found.
- [x] **Step 3: Implement both helpers** (use `new URL`), and move the migration loop into
  `migrate-db.mjs`.
- [x] **Step 4: Run the test, then `npm run migrate`**
  - Expected: PASS, and "nothing applied", with no error.
- [x] **Step 5: Commit**
  - Message: `refactor(migrate): reusable migration runner; tenant database name helpers`

### Task 3: Connection routing in `TenantConnectionProvider`

**Files:**
- Modify:
  - `app/packages/nest-platform/src/tenant-connection.ts`
  - `app/services/platform-core/src/shared/tenant-tx.ts`
  - `app/services/platform-core/src/shared/infrastructure/tenant-tx.adapter.ts`
  - `app/services/platform-core/src/app.module.ts` (provider factory)
- Test: `app/packages/nest-platform/src/tenant-connection.test.ts`

**Interfaces:**
- Consumes: `TenantLocation`, `dbNameFor`, `databaseUrl` (Task 2).
- Produces:
  - `new TenantConnectionProvider(shared: Pool, poolFor: (loc: TenantLocation) => Pool)`.
    Production `poolFor`: `new Pool({ connectionString: databaseUrl(ERP_DATABASE_URL, loc.dbName), max: 5, idleTimeoutMillis: 60_000 })`,
    memoised by `dbName`.
  - `run(ctx, fn, opts?)` routes by the looked-up location. It ignores
    `ctx.tenant.isolationMode`, and remove the "dedicated isolation is not implemented"
    throw.
  - `runCentral<T>(ctx: ErpContext, fn: (db: PoolClient) => Promise<T>): Promise<T>` always
    uses the shared pool, with the same admin logging and RLS.
  - `TenantTx.runCentral` with the same signature over `TxHandle`.
  - `locate(tenantId: string): Promise<TenantLocation>` (private): a short transaction on the
    shared pool that runs `set_config('app.tenant_id')` and then
    `SELECT isolation_mode, db_server, db_name FROM platform.tenant`.
    - It caches only dedicated results. A missing row throws
      `TenantContextError('tenant <id> is unknown')`.
- **Cache miss: one transaction for a shared tenant.** On a cache miss, `run` opens the
  normal shared transaction and reads `isolation_mode, db_server, db_name` inside it, before
  `fn`.
  - If the tenant is shared, it calls `fn` in that same transaction, so a shared tenant costs
    one extra `SELECT` and no extra checkout.
  - If it is dedicated, it commits and releases, caches the location, and then opens the
    tenant's pool.
  - On a cache hit, it goes straight to the tenant's pool.
- Admin path order, as three separate checkouts:
  1. the `admin_access_log` insert on shared, autocommit;
  2. `locate`;
  3. the work, on the target pool.

  Replace the "is unknown or not shared" check. Shared tenants keep exactly today's single
  checkout plus the log.

- [x] **Step 1: Write the failing tests** in `tenant-connection.test.ts`
  - Setup:
    - in `beforeAll`, as migrator, `CREATE DATABASE` a test database and run
      `migrateDatabase` on it;
    - insert tenant D centrally (`isolation_mode='dedicated'`, `db_name=<test db>`) and its
      copy in the test database;
    - in `afterAll`, drop it (`DROP DATABASE … WITH (FORCE)`).
  - Tests:
    - `routes a dedicated tenant to its own database`: `run(ctx(D))` returns
      `current_database()` = the test database name.
    - `routes by the tenant record, not the envelope`: `run(ctx(D, 'shared'))` still returns
      the test database.
    - `runCentral stays on the shared database`: `runCentral(ctx(D))` returns `erp`.
    - `RLS is forced in the dedicated database`: as migrator, in the test database, insert
      copy rows for D and for another uuid X, and one HR department for each. Then
      `run(ctx(D))` sees only D's department.
    - `logs admin access centrally for a dedicated target, even when the work fails`: an
      admin ctx with `actingOnTenantId: D` runs work that throws. Then
      `SELECT count(*) FROM platform.admin_access_log WHERE target_tenant_id = D` on shared
      has gone up by 1.
    - `nested checkout throws across pools`: `runCentral(ctx(D), () => run(ctx(D), …))`
      rejects with "nested database checkout".
    - `unknown tenant is refused`: `run(ctx(randomUUID()))` rejects with `TenantContextError`.
- [x] **Step 2: Run them and see them fail**
  - Run: `npx vitest run packages/nest-platform/src/tenant-connection.test.ts`.
  - Expected: FAIL. The constructor arity is wrong, and the dedicated path throws.
- [x] **Step 3: Implement routing, `runCentral`, `locate` and the admin restructure**, then
  update the adapter, the `TenantTx` interface and the `app.module.ts` factory.
- [x] **Step 4: Run this test file, then `npm test`**
  - Expected: all green. Existing shared behaviour is unchanged.
- [x] **Step 5: Commit**
  - Message: `feat(platform): route dedicated tenants to their own database`

### Task 4: Provisioning command

**Files:**
- Create:
  - `app/scripts/lib/provision-db.ts`
  - `app/scripts/provision-tenant-dbs.ts`
  - `app/scripts/lib/provision-db.test.ts`
- Modify: `app/package.json` (script `"tenant:provision-dbs": "vite-node scripts/provision-tenant-dbs.ts"`)

**Interfaces:**
- Consumes: `migrateDatabase` (Task 2), `databaseUrl` (Task 2), and
  `DrizzleRoleRepository.seedSystemRoles` with `DrizzleCatalogRepository.systemRoles` (as
  `scripts/sync-manifests.ts` uses them).
- Produces:
  - `provisionTenantDb(migratorUrl: string, tenantId: string): Promise<void>`;
  - `CATALOG_TABLES` in FK order: `platform.module`, `feature`, `feature_prerequisite`,
    `permission`, `system_role`, `navigation_item`, `pack`, `pack_version`, `pack_feature`.
- Steps inside `provisionTenantDb`, each logged as `[<tenantId>] <step>`. On failure it
  throws with the step name:
  1. `pg_try_advisory_lock(hashtext(tenantId))` on shared. If it is not acquired, return
     (another run has it).
  2. Read the central row (under `app.tenant_id`). Return if `status <> 'provisioning'`.
  3. If the database is not in `pg_database`: `CREATE DATABASE <db_name> OWNER erp_migrator`
     and `REVOKE CONNECT ON DATABASE … FROM PUBLIC; GRANT CONNECT … TO erp_app`.
  4. In the new database:
     - the schema, grant and default-privilege statements of `01-roles.sql` from
       `CREATE SCHEMA` onward, with `IF NOT EXISTS` where applicable;
     - `migrateDatabase`.
  5. Copy `CATALOG_TABLES` rows from shared: `INSERT … ON CONFLICT DO NOTHING`.
  6. Insert the tenant-row copy (all columns as central) under `app.tenant_id`, with
     `ON CONFLICT DO NOTHING`.
  7. Under `app.tenant_id`, call `seedSystemRoles(tenantId, systemRoles())` in the new
     database. It is already a top-up, so it can be repeated.
  8. On shared: `UPDATE platform.tenant SET status='active' WHERE status='provisioning'`
     under `app.tenant_id`. The directory trigger follows.
- CLI `provision-tenant-dbs.ts`:
  - It reads `DATABASE_URL` (migrator, shared database) and finds tenants from
    `tenant_directory WHERE status='provisioning' AND isolation_mode='dedicated'`.
  - It provisions each one, sets `process.exitCode = 1` on any failure and goes on to the
    next.
  - `--watch` repeats every 10 s until killed.

- [x] **Step 1: Write the failing tests** in `provision-db.test.ts`
  - Setup: insert a central tenant in `provisioning` with a dedicated location.
  - Tests:
    - `provisions a pending tenant`: after `provisionTenantDb`, the database exists, central
      status is `active`, the copy row exists, and the tenant has as many roles as there are
      system-role templates.
    - `is idempotent`: a second call changes nothing; role count and copy row count are
      unchanged.
    - `resumes after a partial run`: create the database by hand first (step 3 done), then
      call it. It completes.
    - `leaves a non-provisioning tenant alone`: an `active` dedicated tenant is skipped.
  - Teardown: `DROP DATABASE … WITH (FORCE)` and delete the central rows.
- [x] **Step 2: Run them and see them fail**
  - Run: `npx vitest run scripts/lib/provision-db.test.ts` (from `app/`; add `scripts/**`
    to the vitest include if it is not covered).
  - Expected: FAIL, module not found.
- [x] **Step 3: Implement `provisionTenantDb` and the CLI**
- [x] **Step 4: Run the tests and see them pass**
- [x] **Step 5: Commit**
  - Message: `feat(tenancy): provisioning command for dedicated tenant databases`

### Task 5: `migrate` and `catalog:sync` reach every dedicated database

**Files:**
- Modify:
  - `app/scripts/migrate.mjs`
  - `app/scripts/sync-manifests.ts`
- Test: `app/scripts/lib/provision-db.test.ts` (extend it), or a new
  `app/scripts/lib/fanout.test.ts`.

**Interfaces:**
- Consumes: `migrateDatabase`, `databaseUrl`, and `DirectoryEntry.isolationMode/dbName`
  (Task 1).

**`migrate.mjs`:**
1. Migrate the database in `DATABASE_URL`.
2. Read `tenant_directory WHERE isolation_mode='dedicated'`.
3. For each `db_name` present in `pg_database`, connect to `databaseUrl(DATABASE_URL, db_name)`
   and run `migrateDatabase`. Skip the ones that are absent.
4. Stop at the first failure (exit non-zero, message names the database).

**`sync-manifests.ts`:**
1. Run the per-manifest sync on the shared database (as today).
2. Run the same manifests on each existing dedicated database.
3. System-role top-up:
   - on the shared database only for tenants with `isolationMode === 'shared'`;
   - for each dedicated tenant, in its own database.

- [x] **Step 1: Write the failing tests**
  - `migrate applies to dedicated databases`: after provisioning a test tenant, delete one
    row from its `hr.schema_migrations`, then run `migrate.mjs` (spawn `node`). The row is
    back.
  - `sync tops up dedicated roles in their own database only`: run `sync-manifests.ts` on
    the HR manifest. Then:
    - the shared database has zero `platform.role` rows for the dedicated tenant (as
      migrator, `app.tenant_id` set to it);
    - the dedicated database has them.
- [x] **Step 2: Run them and see them fail**
  - Run: `npx vitest run scripts/lib`.
  - Expected: FAIL.
- [x] **Step 3: Implement both loops**
- [x] **Step 4: Run the tests and see them pass, then `npm run migrate` and `npm run catalog:sync -- <hr manifest>`**
  - Expected: green, and the commands exit 0.
- [x] **Step 5: Commit**
  - Message: `feat(migrate): migrate and sync every dedicated tenant database`

### Task 6: Platform-core uses `runCentral`, and creation takes an isolation mode

**Files:**
- Modify:
  - `modules/commerce/application/entitlement.ts`
  - `modules/commerce/application/subscriptions.ts` (every `tenantTx.run` → `runCentral`;
    `requireActiveTenant` also accepts `provisioning` in `subscribe` only)
  - `modules/tenancy/application/tenants.ts` (`run` → `runCentral`)
  - `modules/tenancy/application/create-tenant.ts`
  - `modules/tenancy/application/provisioning.ts`
  - `modules/tenancy/application/tenant.repository.ts`, its drizzle implementation
  - `modules/tenancy/presentation/tenant.controller.ts`
  - `app/scripts/hard-delete-tenant.ts`

  All paths above are under `app/services/platform-core/src/` except the last.
- Test:
  - `app/services/platform-core/src/tenant/provisioning.e2e.test.ts`
  - `app/services/platform-core/src/tenant/tenant.e2e.test.ts`

**Interfaces:**
- Consumes: `TenantTx.runCentral` (Task 3), `dbNameFor` (Task 2), `provisionTenantDb`
  (Task 4, from tests only).
- Produces:
  - `CreateTenant = (ctx, name, isolationMode?: 'shared' | 'dedicated') => Promise<Tenant>`;
  - `TenantRepository.insert(tx, id, name, location?: { server: 'main'; dbName: string })`;
  - `Tenant` gains `isolationMode`;
  - request bodies `CreateTenantBody` and `Provision` gain
    `isolationMode: z.enum(['shared','dedicated']).default('shared')`.

**Behaviour:**
- **`createTenant`, dedicated:** inserts the central row with `status='provisioning'`, `db_server='main'`,
  `db_name=dbNameFor(id)`, and does **not** call `access.onTenantCreated`.
- **`createTenant`, shared:** unchanged.
- **`provision`, dedicated:** returns after the subscription, with `admin: null`.
  `Provisioned.admin` becomes `TenantAdminRef | null` in contracts and the portal model.
- **Staff tenant list:** `GET /admin/tenants` (directory) and `GET /admin/tenants/:id`
  include `isolationMode`.
- **Hard delete:** `hard-delete-tenant.ts` refuses a dedicated tenant with
  `not supported for dedicated tenants yet` and exits 1, before exporting.

- [x] **Step 1: Write the failing e2e tests**
  - `POST /admin/tenants/provision {isolationMode:'dedicated', …}`:
    - answers 201 with tenant status `provisioning`, a subscription, and `admin` null;
    - a tenant-user request to `/hr/employees` for it answers 403 `TENANT_INACTIVE`;
    - `POST /admin/tenants/:id/admin-user` answers 409.
  - After `provisionTenantDb(migratorUrl, id)`:
    - `POST /admin/tenants/:id/admin-user` succeeds;
    - a tenant-user `POST /hr/departments` creates a row that is in the dedicated database
      and not in `erp`.
  - `GET /admin/tenants/:id` for the dedicated tenant answers with its status from the
    central row.
  - Shared provisioning without `isolationMode` behaves exactly as before (existing tests
    unchanged).
  - Teardown drops the database.
- [x] **Step 2: Run them and see them fail**
  - Run: `npx vitest run src/tenant` (from `app/services/platform-core`).
- [x] **Step 3: Implement the changes above**
- [x] **Step 4: Run the tests, then `npm test` (from `app/`)**
  - Expected: all green.
- [x] **Step 5: Commit**
  - Message: `feat(tenancy): create dedicated tenants; central rows via runCentral`

### Task 7: Subscription portal

**Files:**
- Modify (under `app/portals/projects/subscription/src/pages/admin/`):
  - `new-tenant/tenant-form/*`
  - `new-tenant/provisioned/*`
  - `tenants/tenant-table/*`
  - `admin.models.ts`
  - `admin-api.ts`

**Interfaces:**
- Consumes: the `isolationMode` body field, `Tenant.isolationMode`, the status
  `provisioning`, and `admin: null` (Task 6).

**Behaviour:**
- **Form:** a "Database" choice, a PrimeNG `p-selectbutton` with "Shared" and "Dedicated",
  default Shared. Helper text under Dedicated: "Own database for this client. It is created by
  the provisioning command; the tenant stays 'Database pending' until then."
- **Provisioned page:** when `admin` is null, show "Database pending — run
  `npm run tenant:provision-dbs`, then create the admin user from the tenant page" instead of
  the admin credentials block.
- **Tenant table:** a "Dedicated" `p-tag` next to the name. Status `provisioning` shows as
  "Database pending" (`STATUS_LABEL`).
- Follow the `angular-structure` skill.

- [x] **Step 1: Implement the changes** and run `npx ng build subscription` (from
  `app/portals`).
  - Expected: build succeeds.
- [x] **Step 2: Check in the browser.** Start the dev stack, open the subscription portal,
  create one dedicated tenant, see "Database pending", run `npm run tenant:provision-dbs`,
  refresh, see the tenant Active with the Dedicated tag, and create its admin user.
- [x] **Step 3: Commit**
  - Message: `feat(portal): choose shared or dedicated database when creating a tenant`

### Task 8: Cluster config and docs

**Files:**
- Modify:
  - `gitops/data/erp-postgres.yaml`: `createdb: true` on the `erp_migrator` managed role;
    pgbouncer `max_db_connections: "20"`.
  - `docs/CURRENT_STATE.md`
  - `planning/Task_Plan.md`: mark the dedicated tier built at "database on the main server"
    level.
  - `app/MODULE_CONTRACT.md:167`

**Behaviour:**
- **The pooler: verify, don't assume.** Read the CNPG Pooler documentation for the deployed
  operator version. Confirm that `[databases]` is a wildcard and that `auth_query` works for
  a new database. Record the answer in CURRENT_STATE.
  - If either needs more, add it to this task. That could be a `pgbouncer.databases` entry,
    or creating the auth function in each new database from `provisionTenantDb`.
- **CURRENT_STATE** records:
  - the one-time dev `ALTER ROLE erp_migrator CREATEDB`;
  - the deploy order `migrate` → `catalog:sync` → `tenant:provision-dbs`;
  - that hard delete is refused for dedicated tenants;
  - that a tenant stuck in `provisioning` is resumed by re-running the command.
- Nothing is applied to the cluster by hand. ArgoCD syncs the gitops change after a push,
  which the owner asks for.

- [x] **Step 1: Make the edits.** Run
  `helm lint`/`kubectl --dry-run=client -f gitops/data/erp-postgres.yaml` where the
  toolchain is available (WSL). If the VPN is down, note it as not checked.
- [x] **Step 2: Commit**
  - Message: `docs: dedicated-database tenants; erp_migrator createdb in gitops`
