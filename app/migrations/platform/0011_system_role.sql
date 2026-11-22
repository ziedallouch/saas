-- Default roles a module declares in its manifest (Documentation §10, "System vs custom
-- roles"). Global templates, like the rest of the catalog: no tenant_id. Each new tenant gets
-- a copy in platform.role (is_system = true) when it is created, so it is usable at once.
-- Replaced wholesale on each manifest sync. The name is global because every tenant copies
-- every template into one namespace: two modules may not both declare "Manager".
CREATE TABLE platform.system_role (
  name        text PRIMARY KEY,
  module_id   uuid NOT NULL REFERENCES platform.module (id),
  permissions text[] NOT NULL,
  position    int NOT NULL
);
CREATE INDEX ON platform.system_role (module_id);

-- Written only by the manifest step (erp_migrator); erp_app reads it to seed a tenant.
REVOKE INSERT, UPDATE, DELETE ON platform.system_role FROM erp_app;
