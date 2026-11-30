# Tenant users and access — design

## Why

A tenant admin must be able to bring their own people into the ERP and decide what each one
can reach, without anyone editing Keycloak or SQL by hand. Today roles can be edited through
the API only, and nothing creates tenant users or writes `platform.user_role` (the HR test
users were set up with SQL). Task_Plan Phase 7: "Tenant Portal: … user management".

## Goals

- Tenant admin lists the tenant's users with their roles.
- Tenant admin adds a user: email, first and last name, a temporary password. Keycloak forces
  a new password at first sign-in.
- Tenant admin disables / re-enables a user (sign-in blocked; nothing deleted).
- Tenant admin sets a user's roles, each with a scope: `self`, `department`, `tenant`.
- Tenant admin creates, edits and deletes custom roles by picking permissions (the existing
  `/roles` API); system roles are shown read-only.

## Non-goals

- Email invites (no SMTP in dev); password reset by the admin.
- Making another user a tenant admin, or removing tenant-admin.
- Deleting a user; editing a user's email.
- Seat limits per pack (no pack defines one).
- Syncing edits made directly in the Keycloak console.

## Anti-goals

- A user from one tenant ever seen or changed by another tenant.
- A role change that only takes effect after the permission cache expires.
- A tenant admin granting a platform role (super-admin…) through this path.

## Approaches

- **A. Own user table, mirrored to Keycloak (chosen).** `platform.tenant_user` holds Keycloak
  id, email, names, status, under RLS like every tenant table; Keycloak holds the login. The
  list and role assignments are one query, it works while Keycloak is down, and it matches
  Documentation §"Provisioning path" step 3. Cost: two stores; console edits drift.
- B. Read Keycloak's group members on each call. No copy, but every page load depends on
  Keycloak, roles must be stitched in code, and isolation rests on reading the right group.

Owner picked A.

## Design

**Data** — migration `platform/0012_tenant_user.sql`:
`tenant_user (tenant_id, id uuid = Keycloak sub, email, first_name, last_name, status
'active'|'disabled', created_at)`, PK `(tenant_id, id)`, unique `(tenant_id, email)`, FORCE RLS
with the standard `tenant_isolation` policy. `user_role` keeps its shape; a composite FK
`(tenant_id, user_id) → tenant_user` is added so a role can only go to a known user of the tenant.

**Keycloak** (`IdentityProvider` grows): `createTenantUser(tenantId, {email, firstName,
lastName, password})` — user in group `/tenants/<id>`, no realm role, password `temporary:
true`; refuses an email that already exists (409). `setUserEnabled(userId, enabled)`.
Provisioning also writes the first admin's `tenant_user` row.

**API** (platform-core, access module, tenant-admin only, 403 otherwise):

| Route | Does |
|---|---|
| `GET /users` | users with `roles: [{roleId, roleName, scope}]` |
| `POST /users` | create in Keycloak, then the row; 201 |
| `PUT /users/:id/status` | `{status}`; Keycloak first, then the row; busts their permissions |
| `PUT /users/:id/roles` | `{roles: [{roleId, scope}]}` replaces all; busts their permissions |

Order for create: Keycloak user first, row second; if the row insert fails the Keycloak user
is disabled so it cannot sign in orphaned. A disabled user's `user_role` rows are kept, so
re-enabling restores access.

**Portal** (main app): an "Administration" menu section shown when the token carries
`tenant-admin`, with **Users** (table, add dialog, roles dialog with a scope per role,
enable/disable with confirm) and **Roles** (table, editor with permissions grouped by module
from `GET /permissions`; system roles read-only). Freya CRUD look, like the HR pages.

**Dev data**: acme-admin and acme-user get their `tenant_user` rows by a one-off local SQL
(no deployed tenants exist yet).

## Left to the builder

Exact component layout, error wording, test split (unit for the use cases, e2e for guards,
isolation and the shapes the portal reads, a fake IdentityProvider in tests).
