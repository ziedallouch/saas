-- Every time a platform user reaches tenant data (ctx.platform.actingOnTenantId), one row
-- here, written before the access happens (HANDOFF §3.2, Server_Architecture §3.3).
-- target_tenant_id, not tenant_id: this is platform evidence about a tenant, not tenant
-- data — it must not be RLS-filtered to the tenant, nor removed by tenant hard delete.
CREATE TABLE platform.admin_access_log (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id         text NOT NULL,   -- Keycloak `sub` of the platform user
  roles            text[] NOT NULL,
  target_tenant_id uuid NOT NULL,   -- no FK: the log outlives the tenant
  request_id       text NOT NULL,   -- the gateway logs route and method under the same id
  at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON platform.admin_access_log (target_tenant_id, at);

-- Append-only, and unreadable from the request path (it has no RLS to scope reads).
REVOKE SELECT, UPDATE, DELETE ON platform.admin_access_log FROM erp_app;
