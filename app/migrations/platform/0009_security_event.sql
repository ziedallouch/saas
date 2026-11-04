-- Security events per tenant (Documentation §10 "Auditing"): permission denials, not only
-- successes — repeated failed reads of salary data is a signal worth having. Tenant-scoped
-- under RLS like any tenant data; append-only for erp_app.
CREATE TABLE platform.security_event (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES platform.tenant (id),
  at         timestamptz NOT NULL DEFAULT now(),
  kind       text NOT NULL CHECK (kind IN ('permission_denied')),
  actor_id   text NOT NULL, -- Keycloak `sub`, or a system principal
  request_id text NOT NULL,
  detail     jsonb NOT NULL -- e.g. {"permission": "hr.payroll.read"}
);
CREATE INDEX ON platform.security_event (tenant_id, at);

ALTER TABLE platform.security_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.security_event FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON platform.security_event
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

REVOKE UPDATE, DELETE ON platform.security_event FROM erp_app;
