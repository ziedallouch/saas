# Tenant Users and Access Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tenant admin lists, adds, disables and re-enables the tenant's users, sets their roles with a scope, and edits custom roles, from the main portal.

**Architecture:** A new `platform.tenant_user` table (RLS) mirrors each Keycloak login of the tenant. The tenancy module owns it and the Keycloak calls (it already owns `IdentityProvider`); the access module owns role assignment (`user_role`). Tenancy reads assignments through `AccessApi` (contracts), never by importing the access folder. The portal adds an Administration section with Users and Roles pages.

**Tech Stack:** NestJS 10, Drizzle, Postgres RLS, zod, vitest; Angular 21 + PrimeNG 21 (Freya).

**Spec:** `docs/superpowers/specs/2026-12-01-tenant-users-design.md`

## Global Constraints

- All routes in this plan are tenant-admin only (`ctx.tenant?.admin`), else 403 `PERMISSION_DENIED` — same check as `requireTenantAdmin` in `modules/access/application/roles.ts`.
- Not visible to the caller's tenant → 404 `NOT_FOUND`. Duplicate email → 409 `CONFLICT`. Bad body → 400 `INVALID_REQUEST` (zod via `parse`).
- Keycloak not configured (`IDENTITY_PROVIDER` is null) → `POST /users` and `PUT /users/:id/status` answer 503 `UNAVAILABLE`; `GET /users` and roles still work.
- Cache busting (`CACHE_BUSTER.bustPermissions`) runs after commit, never inside the transaction.
- Never call the catalog or another pool checkout inside `tenantTx.run` (deadlock note in `roles.ts`).
- Module boundaries: access ⟂ tenancy folders; cross-module calls go through `@erp/contracts` interfaces.
- New users get no realm role (they are plain tenant users); password `temporary: true`.
- `user_role.scope` ∈ `self | department | tenant`.

## Review Focus

- A second tenant's admin calling `PUT /users/:id/roles` or `/status` with the first tenant's user id → 404, nothing changed.
- A role id from another tenant in `PUT /users/:id/roles` → 404 (composite FK / RLS), nothing changed.
- Keycloak create succeeds but the row insert fails (e.g. duplicate email in our table) → the Keycloak user ends disabled, the API returns the error.
- Disabling a user busts their cached permissions; re-enabling keeps their old roles.
- Tenant hard-delete and export still succeed with `tenant_user` present (FK order).

---

### Task 1: tenant_user table and the users API (tenancy)

**Files:**
- Create: `app/migrations/platform/0012_tenant_user.sql`
- Modify: `app/services/platform-core/src/modules/tenancy/application/identity-provider.ts`, `infrastructure/keycloak*.ts`, `application/provisioning.ts`, `tenancy.module.ts`, tenancy schema/repository files
- Create: `modules/tenancy/application/tenant-users.ts`, `presentation/user.controller.ts`, repository methods + test
- Modify: `app/packages/contracts/src/modules/access.ts` and `modules/access/application/on-tenant-created.ts` (the `accessApi` factory) + `role.repository(.drizzle).ts`
- Modify fixtures that insert `platform.user_role` directly: `src/export/export.e2e.test.ts`, `src/permission/permission.e2e.test.ts`, `src/role/role.e2e.test.ts` — insert a `tenant_user` row first.
- Test: `src/tenant/users.e2e.test.ts` (fake Keycloak like `provisioning.e2e.test.ts`)

**Interfaces:**
- Produces (contracts): `AccessApi.assignments(tx: TxHandle): Promise<{ userId: string; roleId: string; roleName: string; scope: Scope }[]>`
- Produces (`IdentityProvider`): `createTenantUser(tenantId: string, u: { email: string; firstName: string; lastName: string; password: string }): Promise<string /* keycloak id */>` — 409 if the username/email exists; `setUserEnabled(userId: string, enabled: boolean): Promise<void>` — on disable also `POST /users/{id}/logout`.
- Produces (HTTP): `GET /users` → `TenantUserView[]` where `TenantUserView = { id, email, firstName, lastName, status: 'active'|'disabled', createdAt, roles: { roleId, roleName, scope }[] }`, ordered by lastName, firstName. `POST /users` body `{ email, firstName, lastName, password (min 8) }` → 201 `TenantUserView`. `PUT /users/:id/status` body `{ status }` → 200 `TenantUserView`.

- [ ] **Step 1: Migration.** `platform.tenant_user (tenant_id uuid NOT NULL REFERENCES platform.tenant(id), id uuid NOT NULL /* keycloak sub */, email text NOT NULL, first_name text NOT NULL, last_name text NOT NULL, status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, email))`, ENABLE+FORCE RLS with the `tenant_isolation` policy from 0002. Then `ALTER TABLE platform.user_role ADD CONSTRAINT user_role_user_fk FOREIGN KEY (tenant_id, user_id) REFERENCES platform.tenant_user (tenant_id, id) ON DELETE CASCADE NOT VALID` (existing dev rows are backfilled by hand). Grants as other tenant tables for `erp_app`. Check `tenantTables` / hard-delete ordering picks the new table up; extend the export e2e expected counts.
- [ ] **Step 2: Failing e2e test** `users.e2e.test.ts`: (a) non-admin → 403 on all three routes; (b) admin creates Ada → 201 with `status:'active', roles: []`, fake Keycloak holds a user in group `/tenants/<t>` with a temporary credential and no realm role; (c) same email again → 409; (d) `GET /users` lists Ada; (e) disable → `status:'disabled'`, fake user `enabled:false`; enable again → active; (f) another tenant's admin: `GET /users` does not list Ada, `PUT /users/<ada>/status` → 404; (g) with `ERP_KEYCLOAK_URL` unset → `POST /users` 503 (if the harness cannot unset it per test, cover 503 in a unit test of `tenantUsers` with `idp = null`).
- [ ] **Step 3: Implement** `IdentityProvider` methods in `KeycloakAdmin` (reuse `tenantGroup`; `credentials: [{ type: 'password', value, temporary: true }]`; read the new id from the `Location` header), `tenantUsers(tenantTx, repo, idp, access, cache)` use case: create = `idp.createTenantUser` then insert row in `tenantTx.run`; on insert failure call `idp.setUserEnabled(id, false)` and rethrow. setStatus = row lookup (404) → `idp.setUserEnabled` → update row → after commit `cache.bustPermissions(ctx, [id])`. list = rows + `access.assignments(tx)` grouped by user. Provisioning: after `provisionTenantAdmin`, upsert the admin's row (names default to `''`… use the email's local part as firstName, `''` lastName) under the target tenant context — idempotent (`ON CONFLICT DO NOTHING`).
- [ ] **Step 4:** Run `npx vitest run src/tenant src/export src/permission src/role` → all pass; `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** `Add tenant users: table, Keycloak calls, GET/POST /users, status`.

### Task 2: role assignment (access)

**Files:**
- Modify: `modules/access/application/role.repository.ts` + drizzle impl + its test; `modules/access/access.module.ts`
- Create: `modules/access/application/user-roles.ts`, `presentation/user-role.controller.ts`
- Test: extend `src/tenant/users.e2e.test.ts` (or `src/role/user-roles.e2e.test.ts`)

**Interfaces:**
- Consumes: `tenant_user` from Task 1 (the FK), `GET /users` shape.
- Produces (HTTP): `PUT /users/:id/roles` body `{ roles: { roleId: uuid, scope }[] }` (max 100, no duplicate roleId → 400) → 200 `{ roleId, roleName, scope }[]` ordered by roleName.
- Produces (repo): `setUserRoles(tx, userId, roles: { roleId: string; scope: Scope }[]): Promise<void>` (delete then insert), `userExists(tx, userId): Promise<boolean>`.

- [ ] **Step 1: Failing test:** admin assigns Ada `[{HR Manager, tenant}]` → 200; `GET /users` shows it; a request as Ada (envelope built from `GET /permissions` resolution, i.e. `callerPermissions`) now holds `hr.employee.read` at tenant scope; replace with `[]` → roles gone; unknown user id → 404; a role id from another tenant → 404 and Ada's roles unchanged; non-admin → 403; the bust is called with `[ada]` (spy on the cache buster or assert the gateway key is gone, as `role.e2e.test.ts` does).
- [ ] **Step 2: Implement** `userRoles(tenantTx, repo, cache)`; inside one tx: `userExists` else 404, `setUserRoles` (map FK violation 23503 to 404 `role not found`), read back; bust after commit.
- [ ] **Step 3:** Run the access + tenant tests and full `npx vitest run` → pass; `tsc` clean.
- [ ] **Step 4: Commit** `Add role assignment: PUT /users/:id/roles`.

### Task 3: Administration pages (portal)

**Files:**
- Modify: `app/portals/shared/auth/auth.ts` (expose `admin: boolean` from realm role `tenant-admin`; do not touch the uncommitted `GATEWAY_URL` line), `app/portals/projects/main/src/main.ts`, `module-menu.ts`
- Create: `app/portals/projects/main/src/pages/admin/admin-api.ts`, `users.ts`, `roles.ts`

**Interfaces:** consumes `GET/POST /users`, `PUT /users/:id/status`, `PUT /users/:id/roles`, `GET/POST/PUT/DELETE /roles`, `GET /catalog` (for the permission list, grouped by module).

- [ ] **Step 1:** Menu: an "Administration" section (`pi-cog`) with Users (`/admin/users`, `pi-user`) and Roles (`/admin/roles`, `pi-shield`), only when the user is tenant-admin. Routes added in `main.ts`.
- [ ] **Step 2: Users page** in the Freya CRUD style of `pages/hr/employees.ts`: table (name, email, status tag, roles as chips with scope), "New user" dialog (email, first, last, temporary password), "Roles" dialog (one row per assignment: role select + scope select, add/remove rows), Disable/Enable with confirm. Error toasts from the API message.
- [ ] **Step 3: Roles page:** table (name, system tag, permission count); editor dialog with name + permissions as checkboxes grouped by module from `/catalog`; system roles open read-only; delete with confirm.
- [ ] **Step 4:** `node node_modules/@angular/cli/bin/ng.js build main` passes.
- [ ] **Step 5: Commit** `Add the Users and Roles pages to the main app`.

### Task 4: Dev data, docs, browser check (controller)

- [ ] Apply 0012 locally; backfill `tenant_user` for acme-admin and acme-user from Keycloak; restart core.
- [ ] Browser as acme-admin on :4211: create a user, give HR Employee at self scope, disable/enable; sign in as the new user and change the temporary password.
- [ ] Update `docs/CURRENT_STATE.md`, tick "user management" progress in `planning/Task_Plan.md`; commit.
