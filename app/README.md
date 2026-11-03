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
| `packages/nest-platform` | `@erp/nest-platform` — `TenantConnectionProvider`, the tenant resolution layer (all tenant data access goes through it); `erpContextMiddleware`, which verifies the gateway's signed envelope |
| `services/platform-core` | `erp-platform-core` NestJS service — Tenant, Catalog (read-only), Pack and Subscription modules. Needs `ERP_DATABASE_URL` (as `erp_app`) and `ERP_CTX_SECRETS` |
| `packages/testing` | `@erp/testing` — cross-tenant isolation harness and its tests |
| `migrations/<schema>/` | plain SQL, applied in name order by `scripts/migrate.mjs` as `erp_migrator` |
| `dev/` | local Postgres: `docker-compose.yml` + the same role setup the CNPG cluster runs |

## Run the tests

The isolation tests need a database. They fail rather than skip when it is missing,
because a skipped isolation test reads as a passing one.

```bash
docker compose -f dev/docker-compose.yml up -d --wait
npm install
DATABASE_URL=postgres://erp_migrator@127.0.0.1:55432/erp npm run migrate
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
