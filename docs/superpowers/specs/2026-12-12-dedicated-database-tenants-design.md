# Dedicated-database tenants — design

Status: draft, awaiting the owner's approval. Date: 2026-12-12.

## Intent

When a super-admin creates a tenant, they choose **Shared** (today's only option) or
**Dedicated database**. Some clients want their data kept apart from other companies'
(legacy clients). Others have a lot of data. A dedicated tenant gets a **new database that we
create**, never a database the client already has.

This builds the dedicated branch the project has planned since day one:
- `isolation_mode` on `platform.tenant`;
- the `TenantConnectionProvider` stub;
- planning/Task_Plan.md "Deferred by design";
- ERP_SaaS_Documentation.md §6.

## Goals

- **Choosing at creation.** The create-tenant form in the subscription portal offers Shared or
  Dedicated. The choice can't be changed later in this version.
- **Business code does not change.** HR, workflow, access and their repositories keep using
  `TenantTx.run`, which now routes to the tenant's database.
- **Same safety net in every database.** A dedicated database has the same schemas, the same
  roles (`erp_migrator` owns, `erp_app` has DML only, no `BYPASSRLS`) and the same
  `FORCE ROW LEVEL SECURITY`.
- **Migrations and catalog sync reach every database.**
- **Room to move a tenant to another server later.** The tenant record says *where* its
  database is (server + database name), so a large tenant can later move to a bigger or
  separate Postgres server with configuration only.

## Non-goals (this version)

- Moving an existing shared tenant to dedicated, or back. The export machinery will be reused
  for that later.
- A second Postgres server. Only the server key `main` exists; the code reads the server from
  the tenant record so a second one can be added.
- Hard delete of a dedicated tenant. It is refused with a clear message. Later work: retention
  copy, then `DROP DATABASE`.
- Per-tenant identity (own Keycloak realm or federation). Dedicated tenants use the same realm
  and the same group model.
- Per-tenant backups or restores. These need a separate server (later).

## Anti-goals

- **The API process must never hold owner or `CREATEDB` rights.** `tenant-connection.ts`
  forbids "a second pool as the table owner". Creating databases is done by a separate
  command that runs with the migrator's credentials, like `migrate`.
- **No query may read a dedicated tenant's data from the shared database, or the reverse.** A
  wrong-pool bug is the worst outcome here: HANDOFF §2.1 notes it is harder to catch than a
  missing `WHERE`.

## Approaches considered

| | What | Trade-off |
|---|---|---|
| A | New database on the existing Postgres server | Cheap, seconds to create. Data is apart, but still shares memory, disk and backups. |
| B | New Postgres server (CNPG cluster) per dedicated tenant | Full isolation, own backups. Needs 0.5–1 GB per tenant; the 4 GB nodes have about 800 MB spare, so today there is room for none. Heavy GitOps automation. |
| **C (chosen)** | A now, with the tenant record holding the database's *location* (server key + database name) so B is configuration later | Delivers what legacy clients need now. A big-data client needs hardware first anyway. |

The owner picked C on 2026-12-12.

## Constraints

- PgBouncer (CNPG `Pooler`) runs in transaction mode, so `SET LOCAL` stays mandatory. It
  pools per (database, user) pair with `default_pool_size: 25`, and Postgres has
  `max_connections: 100` (gitops/data/erp-postgres.yaml). Each dedicated database can add up
  to 25 server connections.
  - The app's pool for each dedicated database is capped small (`max: 5`).
  - PgBouncer gets `max_db_connections` or a lower per-database pool size, so a few dedicated
    tenants cannot exhaust Postgres.
  - The builder must check that the CNPG Pooler routes a database name it was not told about
    (wildcard `[databases]`), and where its `auth_query` function must exist.
- **Roles and schemas.** Roles are cluster-wide, so `erp_app` and `erp_migrator` already
  exist. Each new database needs what `dev/initdb/01-roles.sql` does for `erp`:
  - schemas owned by `erp_migrator`;
  - `USAGE` for `erp_app`;
  - default privileges;
  - `REVOKE ALL ON SCHEMA public FROM PUBLIC`;
  - `GRANT CONNECT` to `erp_app`. `CONNECT` is granted to PUBLIC by default; revoke it from
    PUBLIC so other roles can't connect.
- `erp_migrator` needs `CREATEDB`. This has to change in two places, kept in sync:
  `dev/initdb/01-roles.sql` and the `managed.roles` block in gitops.
- **The connection URL template for the `main` server comes from environment configuration.**
  No credentials are ever stored in the database.

## The design

### Where each table lives

A dedicated database gets **the full schema**: every migration in `app/migrations/*`.

**Central rows stay in the shared database.** These are the authoritative copies:
- `platform.tenant`: the record, status and location;
- `platform.tenant_directory`;
- `platform.subscription` and `platform.subscription_change`;
- `platform.admin_access_log`;
- `platform.retained_record`.

**Tenant rows live only in the tenant's database:**
- `hr.*` and `workflow.*`;
- `platform.role`, `role_permission`, `user_role` and `tenant_user`;
- `platform.security_event`.

**Global catalog rows are copied into every database by catalog sync**, because tenant rows
reference them:
- `module`, `feature`, `feature_prerequisite`;
- `permission`, `navigation_item`, `system_role`;
- `pack`, `pack_version`, `pack_feature`.

**The dedicated database holds a copy of its own `platform.tenant` row**, because every tenant
table references `platform.tenant(id)` with a foreign key. The copy exists only for those keys:
- it is written once, when the database is provisioned;
- status and name are never read from it, only from the central row.

### Tenant record

New columns on `platform.tenant` (shared database):
- `db_server text NULL`: a configuration key, `main` for now;
- `db_name text NULL`: `erp_t_<uuid without dashes>`.

Both are NULL for shared tenants and set at creation for dedicated ones, with a CHECK that ties
them to `isolation_mode`.

New tenant status `provisioning`:
- added to the CHECK on `status`;
- a dedicated tenant is created in it and moves to `active` when its database is ready;
- every tenant request already passes the access guard
  (`packages/nest-platform/src/access.ts:68`, which refuses any status but `active` with
  `TENANT_INACTIVE`), and jobs are refused in `gateway/src/job-context.ts:39`, so nothing
  reaches a half-built database.

Adding `provisioning` to `TenantStatus` in `@erp/contracts` is the one contract change.
Exhaustive switches on that type must handle it. `TenantState` gets no location field (see
routing).

`tenant_directory` also carries `isolation_mode`, `db_server` and `db_name`, kept in step by
its trigger. Existing rows backfill to `shared` and NULL.
- The provisioning command and `migrate` find dedicated tenants there without bypassing RLS.
- The staff list can show a "Dedicated" tag.
- The directory is readable by any `erp_app` connection, so database names become visible to
  the app. That is accepted: the names are derived from tenant ids and are not secrets.

### Connection routing (`TenantConnectionProvider`)

- **`run(ctx, fn)` for a tenant caller:** routes by the tenant's location.
  - Shared: today's path.
  - Dedicated: a `pg.Pool` per database name, created on first use from the server's URL
    template, `max: 5`, and kept for the life of the process.
  - Inside it: the same `BEGIN`, `set_config('app.tenant_id', …, true)`, nested-checkout guard
    and rollback handling.
- **Where the location comes from.** The provider looks it up itself, by tenant id, and does
  not trust the envelope for it.
  - The lookup is a short transaction on the shared pool: `app.tenant_id` set, then the
    central `platform.tenant` row read under RLS.
  - The shared connection is released before the tenant's pool is checked out, so the
    nested-checkout guard never trips.
  - The result is cached in-process (tenant id → `{ mode, server, name }`). A location never
    changes in this version, so the cache cannot go stale.
  - This covers every caller the same way, including the gateway's bootstrap envelope on
    `/entitlement` and `/permissions` (it says `isolationMode: 'shared'` without reading
    anything) and admin callers.
- **Admin path (`ctx.platform.actingOnTenantId`):** `checkedOut` is restructured into three
  separate checkouts, one after another:
  1. the `admin_access_log` insert: autocommit, on the **shared** database, before any tenant
     access, as today;
  2. the location lookup, using the cache;
  3. the work, on the tenant's pool.

  This replaces today's "refuse non-shared".
- **`/entitlement` and `/permissions`.** Entitlement reads the tenant state and subscription,
  which are central, so it uses `runCentral`. Permissions read `role` and `user_role`, which
  are tenant rows, so they use `run`, which routes by the looked-up location.
- **New `runCentral(ctx, fn)`:** a transaction on the shared database under the tenant's
  `app.tenant_id`, for the platform-owned rows listed above.
  - Used only by the tenancy module (the tenant row), commerce (subscription, entitlement) and
    admin logging. HR, workflow and access keep using `run`.
  - For a shared tenant, `run` and `runCentral` reach the same database, so nothing changes
    for them.
- **`runForNewTenant`:** stays on the shared database and writes the central row.

### Creating a dedicated tenant

1. **The super-admin creates the tenant.** In the subscription portal → create tenant, a new
   choice says "Database: Shared / Dedicated".
   - Endpoint: `POST /admin/tenants` takes `isolationMode` (default `shared`).
2. **The API inserts the central rows**, then tells the admin "database pending".
   - Central rows: the tenant (status `provisioning`, location set) and the subscription.
   - For a dedicated tenant, roles seeding (`access.onTenantCreated`), the Keycloak admin and
     the first admin's `tenant_user` row are **not** done here, because the database does not
     exist yet. `provision` returns after the subscription.
3. **The provisioning command creates the database.** It runs
   `npm run tenant:provision-dbs`, with the migrator's credentials, once (dev, deploy) or with
   `--watch` as a worker. For each tenant in `provisioning`, it:
   1. `CREATE DATABASE erp_t_… OWNER erp_migrator`;
   2. sets up the schemas and grants;
   3. runs every migration;
   4. runs catalog sync for that database;
   5. inserts the tenant-row copy;
   6. seeds the default roles: the same code as `access.onTenantCreated`, under the tenant's
      `app.tenant_id`;
   7. sets the central status to `active`.

   Each step can be repeated safely. A failure leaves the tenant in `provisioning` and names
   the step.
4. **The admin finishes setup.** The first tenant-admin is created with the existing
   idempotent `POST /admin/tenants/:id/admin-user`, which now writes `tenant_user` to the
   tenant's database.
   - The staff portal shows "Database pending" until step 3 is done, then the usual
     "Create admin user" action.

### Operations that touch both databases

**Rule:** the central write commits first, then the tenant-database write. The tenant-database
write must be idempotent, so a failure can be repaired by re-running it. There is no
distributed transaction.

| Operation | Where it writes |
|---|---|
| Create tenant (`provision`) | Central only for a dedicated tenant: the tenant row (`provisioning`), then the subscription. `subscriptions.ts:29` accepts `provisioning` as well as `active` for the first subscribe only. Today it requires `active`. |
| Provisioning command | Creates the tenant database; sets the central status to `active` as its last step. |
| First admin user (`POST /admin/tenants/:id/admin-user`) | Keycloak, then `tenant_user` in the tenant database. It already refuses tenants that are not `active`, so it waits for provisioning. |
| Pack change | Central subscription first. Any role or permission top-up goes through `run`, so it lands in the tenant database, and catalog sync's top-up repairs it if it failed. |
| Suspend, reactivate, soft delete | Central tenant row only. |
| Hard delete | Refused for dedicated tenants (409). |

### Provisioning command details

**Lock.** A per-tenant `pg_try_advisory_lock` on the shared database, so a one-shot run and a
`--watch` worker never provision the same tenant at once.

**Each step is idempotent:**
- **Create the database:** checks `pg_database` first. `CREATE DATABASE` is itself atomic, so
  there is no half-created database to detect.
- **Schemas and grants:** use `IF NOT EXISTS` and plain `GRANT`, which can be repeated.
- **Migrations:** the history tables skip what is already applied.
- **Catalog sync:** upserts.
- **Tenant-row copy:** `ON CONFLICT DO NOTHING`. The copy carries the same values as the
  central row, including `isolation_mode` and `db_*`, so it passes the CHECK.
- **Role seed:** skipped when the tenant already has system roles.

There is no new state column. A failure is logged with the step name and the command exits
non-zero. A tenant stuck in `provisioning` stays visible as "Database pending" in the staff
list. Re-running the command resumes it, and a super-admin can soft-delete it like any other
tenant.

### Migrations and catalog sync

- **`scripts/migrate.mjs`** migrates the shared database first. Then it lists dedicated
  databases (central `tenant` rows with `db_name`, read through `tenant_directory`) and runs
  the same migrations on each, with one history table per schema per database (as today).
  - It skips a dedicated database that does not exist yet (checked in `pg_database`). The
    provisioning command migrates that one itself.
  - A failure stops the command with a non-zero exit code and names the database.
  - A re-run skips what was already applied.
  - One broken tenant database therefore blocks the deploy for everyone. That is deliberate:
    the new app version must never run against an old schema, which is today's rule for the
    shared database.
- **Connection URLs.** `migrate` and `sync-manifests` connect to each database from a migrator
  URL template per server key, with the database name filled in. This is separate from the
  app's `erp_app` template.
- **`scripts/sync-manifests.ts`** syncs the shared database, then each dedicated database:
  the catalog tables and the system-role top-up for that tenant.

### Export and hard delete

- Export goes through `provider.run()` (`tenant-export.ts:27`) and `tenantTables()`, so it
  works unchanged on a dedicated database.

### Pools

- **Per process:** at most 5 connections × the number of dedicated tenants actually used.
  - Pools set `idleTimeoutMillis`, so an unused pool holds no connections. The pool object
    itself is cheap and stays.
- **Server-wide:** the real cap is PgBouncer's per-database limit (`max_db_connections`)
  against Postgres's `max_connections: 100`.

### Dev setup

- `dev/initdb/01-roles.sql` gains `CREATEDB` for `erp_migrator`. initdb only runs on a fresh
  volume, so an existing dev database needs a one-time `ALTER ROLE erp_migrator CREATEDB` as
  `postgres`. Document it in CURRENT_STATE.
- The e2e harness creates a dedicated test tenant through the provisioning command and drops
  its database afterwards.
- Hard delete of a dedicated tenant answers 409 with "not supported for dedicated tenants
  yet".

### Portals

- **Subscription portal (staff):**
  - the create-tenant dialog gets a Shared / Dedicated choice (Shared preselected);
  - the tenant list shows a "Dedicated" tag;
  - a tenant in `provisioning` shows "Database pending".
- **Main portal:** unchanged.

## Tests that prove it

- **Isolation:**
  - a dedicated tenant's HR rows exist in its own database and none are in `erp`;
  - a shared tenant's rows are not in the dedicated database;
  - the same `erp_app` in a dedicated database still sees only its `app.tenant_id` rows
    (RLS still forced).
- **Admin path:** an admin reading a dedicated tenant logs to the shared database's
  `admin_access_log`, and the reads come from the tenant's database.
- **Provisioning:**
  - a tenant in `provisioning` is refused by the gateway;
  - the provisioning command is idempotent: run it twice and get the same result;
  - after it runs, the tenant is `active` and has default roles.
- **Migrations:** after adding a migration, `migrate` applies it to the shared database and to
  every dedicated database. A failure exits non-zero and names the database.
- **Nested checkout:** the guard still fires across pools, so a dedicated `run` inside a
  `runCentral` throws.

## Decided by the owner

- Option C (2026-12-12).
- Shared or dedicated is chosen at creation.
- The dedicated database is a new one we create.
- Reasons for a dedicated database: legacy clients wanting their data apart, and clients with a
  lot of data.

## Calls I made (the owner may overrule)

- Same Keycloak realm and group model for dedicated tenants.
- Subscription, billing, the tenant list and the admin access log stay central.
- Moving a shared tenant to dedicated: later.
- Hard delete of a dedicated tenant: refused for now.
- Database creation is a separate command or worker with the migrator's credentials, not the
  API, so the API never holds `CREATEDB` or owner rights.
- A dedicated tenant waits in a new `provisioning` status until its database is ready.

## Left to the builder

- Pool caps and the PgBouncer settings. Verify the wildcard routing and `auth_query` on the
  CNPG Pooler.
- How `--watch` polls (interval, logging).
- How the server URL template is named in env (one variable per server key).
- Drizzle wiring for the per-database pools.
