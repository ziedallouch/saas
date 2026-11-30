# app — ERP SaaS application code

**NestJS** (backend) + **Angular** (frontend). The stack and architecture are already
decided — see `../planning/Task_Plan.md`, `../planning/Server_Architecture.md` and
`../planning/ERP_SaaS_Documentation.md`. Do not re-open those decisions.

Infrastructure for the cluster this runs on lives at the repo root
(`gitops/`, `terraform/`, `ansible/`).

## Layout

| Path | What |
|---|---|
| `packages/contracts` | `@erp/contracts` — context envelope schema, permission format, error codes |
| `packages/nest-platform` | `@erp/nest-platform` — `TenantConnectionProvider`, the tenant resolution layer (all tenant data access goes through it); `erpContextMiddleware`, which verifies the gateway's signed envelope; `@RequireFeature` / `@RequirePermission`, the service-side re-checks from the envelope; `scopeFilter()`, the self/department/tenant predicate added to queries alongside RLS; `exportTenant()`, the per-tenant NDJSON dump |
| `services/platform-core` | `erp-platform-core` NestJS service, split into capability modules under `src/modules/`: `tenancy` (tenants, provisioning, export), `catalog` (read-only catalog, manifest sync), `commerce` (packs, versions, subscriptions, soft-lock), `access` (permissions, roles, the menu). Each module has `domain/` (pure rules), `application/` (use cases, no framework imports), `infrastructure/` (Drizzle repositories, its `schema.ts`) and `presentation/` (controllers, DTOs). `src/shared/` holds the cross-module kernel: the `TenantTx` port and adapter, `AppError` and the global filter, `CacheBuster`, `adminFor`. `AppModule` is the composition root. Needs `ERP_DATABASE_URL` (as `erp_app`), `ERP_CTX_SECRETS` and `ERP_REDIS_URL` (busts the gateway's entitlement cache). Tenant provisioning also needs `ERP_KEYCLOAK_URL` and `ERP_KEYCLOAK_SECRET`; without them it answers 503 and the rest runs |
| `architecture/` | Architecture tests: dependency-cruiser layer and cross-module rules, the raw-SQL scan, table ownership. `npm test` runs them with everything else. Raw SQL is allowed only where `architecture/no-sql.ts` lists it (tenant connection, export, hard-delete and table listing in `nest-platform`, `packages/nest-platform/src/scope.ts` whole, migrations, the two migrator scripts in `scripts/`, tests); everything else goes through Drizzle |
| `services/gateway` | `@erp/gateway` — entitlement and permission resolution (one Redis read, platform-core fallback), tenant envelope minting, `TokenVerifier` (Keycloak access tokens against cached JWKS, with the `tenant_id` XOR platform-role check), and `jobContext()` — the entitlement check every background job must pass. HTTP server in `src/server.ts` (`npm run gateway`, :8081): bearer token → signed envelope → platform-core; staff choose a tenant with the `x-erp-acting-on` header |
| `packages/testing` | `@erp/testing` — cross-tenant isolation harness and its tests |
| `migrations/<schema>/` | plain SQL, applied in name order by `scripts/migrate.mjs` as `erp_migrator` |
| `portals/` | Angular 21 + PrimeNG workspace on the **Freya** template (reference copy in `freya/` at the repo root, gitignored). `projects/subscription` = staff portal (:4200), `projects/main` = tenant portal and the ERP (:4201); Freya's layout and theme in `shared/`, used by both through the `@/` alias. Its own `package.json`, not an npm workspace of `app/` |
| `dev/` | local Postgres and Redis (`docker-compose.yml`) + the same role setup the CNPG cluster runs; Keycloak with the `erp` realm (`keycloak/erp-realm.json`), opt-in |

## Run it locally

Needs Docker Desktop running and Node 18+. From `app/`, in PowerShell:

```powershell
npm install
npm run db:up                                                         # Postgres :55432 and Redis :56379, in Docker
$env:DATABASE_URL = "postgres://erp_migrator@127.0.0.1:55432/erp"; npm run migrate
npm run catalog:sync -- <module>/manifest.json                        # deploy step: features + permissions into the catalog
npm run tenant:hard-delete -- <tenantId> --export-to <file>           # ops, irreversible: export, then delete (see the script)
npm run dev                                                           # platform-core on http://localhost:3000
```

Every route needs the gateway's signed context, so a browser or plain `curl` straight to
:3000 gets `403 CONTEXT_INVALID` — that is correct; go through the gateway (below). Without
Keycloak, `npm run call` in a second window signs a dev context and calls the API directly:

```powershell
npm run call -- GET /catalog
npm run call -- POST /admin/tenants '{\"name\":\"Acme\"}'
npm run call -- GET /admin/tenants/<id> --on <id>          # staff acting on that tenant
npm run call -- GET /subscription --tenant <id>            # as a user of that tenant
npm run call -- GET /admin/packs --as support
```

`npm run db:down` stops the database; the data is lost with the container.

### Keycloak (optional)

Real logins for the portals. Copy `dev/.env.example` to `dev/.env` and fill in the admin
password, the test users' password, and `KC_DEV_TENANT_ID` (the id of the tenant the
`/tenants/acme` group stands for, e.g. the one `POST /admin/tenants` returned). Then:

```powershell
npm run auth:up        # Keycloak on http://localhost:58080, realm `erp` from dev/keycloak/erp-realm.json
```

| | |
|---|---|
| Admin console | http://localhost:58080/admin, user `admin` |
| Test users | `superadmin`, `product`, `pricing` (staff, group `/staff`); `acme-admin` (`tenant-admin`), `acme-user` (group `/tenants/acme`) |
| Clients | `erp-admin-portal` (:4200) and `erp-tenant-portal` (:4201), public with PKCE; `erp-dev-cli`, password grant for local scripts only |
| Provisioning | `erp-platform-core`, confidential, service account. `npm run dev` sets `ERP_KEYCLOAK_URL=http://127.0.0.1:58080` and `ERP_KEYCLOAK_SECRET` from `KC_PLATFORM_CORE_SECRET` in `dev/.env`. Use the staff portal's New tenant page, or `npm run call -- POST /admin/tenants/provision '{\"name\":\"Globex\",\"packVersionId\":\"<id>\",\"adminEmail\":\"a@globex.test\"}'` |
| Token | `iss` `http://localhost:58080/realms/erp`, `aud` `erp-gateway`, `tenant_id` from the group attribute, realm roles |

The realm is imported on the container's first start only. After changing the realm file or
`KC_DEV_TENANT_ID`, recreate the container: `docker compose -f dev/docker-compose.yml --profile auth rm -sf keycloak`, then `npm run auth:up`.
From Node 18, call it on `127.0.0.1:58080`, not `localhost` (which resolves to IPv6 `::1`,
where nothing listens); the token's `iss` stays `localhost`.

### Gateway

With platform-core (`npm run dev`), Redis and Keycloak running, in another window:

```powershell
npm run gateway        # http://localhost:8081 -> platform-core :3000, CORS for :4200 and :4201
```

Call it with `Authorization: Bearer <Keycloak access token>`. Staff acting on a tenant add
`x-erp-acting-on: <tenantId>`; the header is ignored for tenant users. Client `x-erp-ctx*`
headers are never forwarded. A tenant user whose `tenant_id` has no row in `platform.tenant`
gets `403 unknown tenant` — after `npm run db:down`, recreate the tenant `KC_DEV_TENANT_ID` points to.
Env (dev defaults in `scripts/gateway.ts`): `ERP_PLATFORM_CORE_URL`, `ERP_CTX_SECRETS`, `ERP_REDIS_URL`,
`ERP_OIDC_ISSUER`, `ERP_OIDC_JWKS_URL`, optional `ERP_OIDC_AUDIENCE` (`erp-gateway`), `ERP_CORS_ORIGINS`
and `ERP_GATEWAY_PORT` (8081 — 8080 is taken by another service on the dev box).

### Portals (Angular)

Needs **Node 20.19+** (Angular 21); the services still run on Node 18. With nvm-windows:
`nvm install 22.23.5 64`, then `nvm use 22.23.5` from an **admin** shell.

```powershell
cd portals
npm install
npm run start:subscription   # http://localhost:4200, staff
npm run start:main           # http://localhost:4201, tenant users
npm run build                # both
```

Both need Keycloak (`npm run auth:up`), platform-core (`npm run dev`) and the gateway (`npm run gateway`) running.
Opening an app redirects to Keycloak (Authorization Code + PKCE, `keycloak-js` 26.0.7, tokens in memory only).
The subscription app takes staff accounts (`superadmin`, `product`, `pricing`), the main app tenant users
(`acme-admin`, `acme-user`); the wrong kind gets an "Access denied" page. Calls to the gateway carry the bearer
token (refreshed under 30s left); a 401 sends the user back to the login. Endpoints are hard-coded for localhost
in `shared/auth/auth.ts`.

## Run the tests

The isolation tests need the database above. They fail rather than skip when it is
missing, because a skipped isolation test reads as a passing one.

```bash
npm test
```

This includes `architecture/architecture.test.ts`: a layer or cross-module import that points the wrong
way, or raw SQL outside the allowlist, fails the suite.

CI runs the same steps (`../.github/workflows/app.yml`).

## Rules the schema already enforces (and the tests check)

- `erp_app` is DML only, no `BYPASSRLS`, cannot create tables or read migration history.
- Every table with a `tenant_id` column has RLS **enabled and forced**, `tenant_id` leads
  an index, and it is never part of the primary key. The test finds those tables from
  catalog metadata, so a new table cannot be left out of the check.
- Policies read `NULLIF(current_setting('app.tenant_id', true), '')::uuid`. Once a pooled
  connection has seen a `SET LOCAL`, the variable reads back as `''`, not NULL, and
  `''::uuid` raises an error instead of returning no rows.
- Child tables reference `(tenant_id, role_id)`, not just `role_id`, so a row can never
  point at another tenant's role.
