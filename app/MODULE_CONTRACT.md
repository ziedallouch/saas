# Module plugin contract

What an ERP module (HR first) must provide to plug into the platform, and what it gets for free.
Design: `planning/ERP_SaaS_Documentation.md` §7b, §10, §11. Every rule below is enforced by
code or a test that already exists; the file named for each is the reference.

A module called `hr` is used as the example. Codes use the locked convention:
features `module.feature`, permissions `module.resource.action`, lower-case snake segments.

## 0. Shape of a backend module

A module is a folder under `services/platform-core/src/modules/<name>/` with four layers:

- `domain/`: pure rules, no framework, no database; may import `@erp/contracts` types only.
- `application/`: use cases against ports; no Nest or Drizzle imports. Wired in `<name>.module.ts` with `useFactory`.
- `infrastructure/`: Drizzle repositories. The module's tables are defined once, by their owner, in `infrastructure/schema.ts`.
- `presentation/`: controllers and DTOs; never imports infrastructure.

Its public interface (the `*Api` type and its injection token) lives in `@erp/contracts/src/modules`. Another module
calls it through the token, never by importing the module's files. The module is `@Global()` and exports the token;
`AppModule` composes them. Raw SQL is allowed only where `app/architecture/no-sql.ts` lists it. Never hold a tenant
connection (an open `TenantTx`) while checking out another pool connection: with a small pool that deadlocks.
`TenantConnectionProvider` enforces it: a second tenant transaction, or a `dbOfPool` read or transaction, inside an
open one throws `nested database checkout while a tenant transaction is open`. The architecture tests
(`architecture/architecture.test.ts`, part of `npm test`) enforce the structure.

Adding a module `<m>`:

1. Create `services/platform-core/src/modules/<m>/` with the layers above and `<m>.module.ts`; register `<M>Module`
   in the `imports` of `AppModule` (`services/platform-core/src/app.module.ts`).
2. Define its tables with `pgSchema('<m>').table(...)`, never in schema `platform` (whose tables the platform modules own).
3. Add `<m>: '<m>'` to `SCHEMA_OWNERS` in `architecture/architecture.test.ts`: until then the ownership test fails on
   every table the module defines.

The sections below cover what a business module (HR) adds on top.

## 1. Manifest — what the module declares

`services/platform-core/src/modules/hr/manifest.json`, next to the module's code, synced into the catalog at every
deploy, after migrations:

```bash
DATABASE_URL=postgres://erp_migrator@…/erp npm run catalog:sync -- services/platform-core/src/modules/hr/manifest.json
```

```json
{
  "module": "hr",
  "name": "Human resources",
  "features": [
    { "code": "hr.employee", "name": "Employees" },
    { "code": "hr.leave", "name": "Leave", "requires": ["hr.employee"] }
  ],
  "permissions": ["hr.employee.read", "hr.leave.read", "hr.leave.write", "hr.leave.approve"],
  "roles": [
    { "name": "HR Manager", "permissions": ["hr.employee.read", "hr.leave.read", "hr.leave.approve"] }
  ],
  "navigation": [
    { "code": "leave", "label": "Leave", "route": "/hr/leave", "feature": "hr.leave", "permission": "hr.leave.read" }
  ]
}
```

| Key | Meaning | Rules checked at sync (`ModuleManifest` in `@erp/contracts`, `manifest-sync.ts`) |
|---|---|---|
| `features` | The unit sold in packs | Own module prefix only; `requires` must exist, be active and form no cycle. A **new feature is entitled to nobody** until an admin adds it to a pack |
| `permissions` | What roles are built from | Own module prefix only. Removed from the manifest = deprecated, never deleted |
| `roles` | Default roles | Only this manifest's permissions. Names are **global** (every tenant copies every module's roles into one namespace), so prefix them: "HR Manager", not "Manager". Copied into each **new** tenant as `is_system` roles, which tenants cannot edit or delete. Existing tenants do not receive later changes yet (QUESTIONS.md, Q12 follow-up) |
| `navigation` | Menu items | Must name a feature and a permission of this manifest. Not entitled → shown locked; permission not held → not shown |

A manifest that fails any rule changes nothing and fails the deploy.

## 2. Schema and migrations

- The module's tables live in its own schema (`hr`). A **new** schema must be added in two
  places that must stay in sync: `app/dev/initdb/01-roles.sql` and the `postInitApplicationSQL`
  of `gitops/data/erp-postgres.yaml` (`CREATE SCHEMA … AUTHORIZATION erp_migrator`, `USAGE` and
  default DML privileges for `erp_app`). `hr` is already there.
- Migrations: `app/migrations/hr/NNNN_name.sql`, applied in name order by `npm run migrate`
  as `erp_migrator`, with a history table per schema (`scripts/migrate.mjs`).
- Every **tenant-scoped table**:
  - has `tenant_id uuid NOT NULL` **directly** (never derived through a join);
  - has a surrogate primary key, and an index that **starts with** `tenant_id`; `tenant_id`
    is not part of the primary key;
  - has RLS **enabled and forced**, with the platform's policy:
    ```sql
    ALTER TABLE hr.x ENABLE ROW LEVEL SECURITY;
    ALTER TABLE hr.x FORCE ROW LEVEL SECURITY;
    CREATE POLICY tenant_isolation ON hr.x
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
    ```
  - references another tenant table through a **composite** FK `(tenant_id, x_id)` →
    `UNIQUE (tenant_id, id)`, so a row can never point at another tenant's row
    (`platform/0002_rbac.sql` is the pattern).
- The isolation suite (`packages/testing/src/isolation.test.ts`) finds every table with a
  `tenant_id` column and fails CI if RLS is not forced or the index rule is broken. Nothing to
  register.

## 3. Data access

- All tenant data goes through `TenantConnectionProvider.run(ctx, db => …)` from
  `@erp/nest-platform`. It sets `app.tenant_id` with `SET LOCAL` per transaction (PgBouncer
  runs in transaction mode, so a plain `SET` would leak between tenants). Never open a
  connection of your own.
- Row scope (`self` / `department` / `tenant`, per permission) is added to queries with
  `scopeFilter(ctx, 'hr.leave.read', target)`, on top of RLS. It returns a Drizzle `SQL` fragment
  and fails closed (`false`) when the permission is not held:
  `db.select().from(leave).where(and(eq(leave.year, 2026), scopeFilter(ctx, 'hr.leave.read', target)))`.

## 4. Routes

Every controller sits behind `erpContextMiddleware` (signed gateway envelope; failure = 403).
Each route declares both checks, which read only the envelope:

```ts
@RequireFeature('hr.leave')          // not entitled → 403 FEATURE_NOT_ENTITLED (portal: upgrade prompt)
@RequirePermission('hr.leave.read')  // not held     → 403 PERMISSION_DENIED, recorded as a security event
```

The permission is checked first: a user without it gets `PERMISSION_DENIED` and never learns
whether the tenant has the feature. A malformed code fails at startup, not at request time (`packages/nest-platform/src/access.ts`).
`tenant-admin` grants no module permission: check permissions, never roles.

## 5. Export, hard delete, retention

Nothing to write. Any table with `tenant_id` is included automatically, in FK order, by the
per-tenant export (`exportTenant`) and by hard delete (`hardDeleteTenant`, reversed order).
A table whose rows must outlive the tenant (statutory retention, Q8) is marked:

```sql
COMMENT ON TABLE hr.x IS 'erp:retain';
```

Limit: the export writes values as node-postgres returns them; a `bytea` column needs work
first (`tenant-export.ts`).

## 6. Scheduled jobs

A job declares the feature it belongs to and the permissions it needs, and is dispatched only
with the context `jobContext()` (`@erp/gateway`) returns:

```ts
const spec = { name: 'hr.leave.accrual', feature: 'hr.leave', permissions: ['hr.leave.write'] };
const d = await jobContext(resolver, spec, tenantId);
if (d.run) await runJob(d.ctx); else log(d.reason); // no retry this tick
```

A tenant whose pack no longer includes the feature (soft-lock), or that is suspended, gets
`run: false` on the next tick. The job then goes through the same guards and RLS as an HTTP
request.

## Not in the contract yet

- **Relationship-based checks**: only one exists so far. `GET /hr/me` returns the caller's own
  employee record (matched on `ctx.subject.userId` = `hr.employee.user_id`) behind
  `@RequireFeature('hr.employee')` and **no permission**: self-access is a relationship, not a role.
  Approval chains (leave) come with `hr.leave` and are not a pattern yet.
- **`PeopleDirectory` port** (`@erp/contracts`, token `PEOPLE_DIRECTORY`): how access learns the
  caller's `employeeId` / `departmentId` for the `self` and `department` scopes without depending
  on HR. HR provides it; access injects it optionally and calls `whoIs(userId, tx)` on the tenant
  transaction it already holds. No HR, no linked employee, or an employee who left → both fields
  absent → those scopes match nothing. Whatever changes the link (login, department, status) busts
  that user's cached permissions after commit (`CacheBuster.bustPermissions`). Only HR implements
  it; a second provider would need a decision on precedence.
- **Lifecycle events** a module can subscribe to: wait for a broker (Q10, Q14).
- **Dedicated-database tenants** (built 2026-12-12): `TenantConnectionProvider.run` looks up the tenant's
  `db_server`/`db_name` (cached) and routes to a per-database pool (`max: 5`); shared tenants use the shared pool.
  Central rows (`platform.tenant`, subscription, admin access log) go through `runCentral`, always on the shared
  database. Not built: moving a shared tenant to dedicated, a separate Postgres server (only server key `main`).
