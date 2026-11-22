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
| `services/platform-core` | `erp-platform-core` NestJS service — Tenant, Catalog (read-only), Pack, Subscription, Permission and Role modules. Needs `ERP_DATABASE_URL` (as `erp_app`), `ERP_CTX_SECRETS` and `ERP_REDIS_URL` (busts the gateway's entitlement cache) |
| `services/gateway` | `@erp/gateway` — entitlement and permission resolution (one Redis read, platform-core fallback), tenant envelope minting, `TokenVerifier` (Keycloak access tokens against cached JWKS, with the `tenant_id` XOR platform-role check), and `jobContext()` — the entitlement check every background job must pass. No HTTP server yet |
| `packages/testing` | `@erp/testing` — cross-tenant isolation harness and its tests |
| `migrations/<schema>/` | plain SQL, applied in name order by `scripts/migrate.mjs` as `erp_migrator` |
| `dev/` | local Postgres: `docker-compose.yml` + the same role setup the CNPG cluster runs |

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

There is no UI yet (Angular comes later), and no gateway. Every route needs the
gateway's signed context, so a browser or plain `curl` gets `403 CONTEXT_INVALID` — that
is correct. In a second window, `npm run call` signs a dev context and calls the API:

```powershell
npm run call -- GET /catalog
npm run call -- POST /admin/tenants '{\"name\":\"Acme\"}'
npm run call -- GET /admin/tenants/<id> --on <id>          # staff acting on that tenant
npm run call -- GET /subscription --tenant <id>            # as a user of that tenant
npm run call -- GET /admin/packs --as support
```

`npm run db:down` stops the database; the data is lost with the container.

## Run the tests

The isolation tests need the database above. They fail rather than skip when it is
missing, because a skipped isolation test reads as a passing one.

```bash
npm test
```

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
