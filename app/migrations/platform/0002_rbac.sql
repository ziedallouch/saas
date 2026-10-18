-- Tenant-defined roles live here, never in Keycloak (Task_Plan, decisions table).
-- Surrogate PKs; tenant_id directly on every table and leading an index.

CREATE TABLE platform.role (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES platform.tenant (id),
  name       text NOT NULL,
  is_system  boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Two tenants may both have "Manager"; one tenant may not have it twice.
  UNIQUE (tenant_id, name),
  -- Target for the composite FKs below, so a child row can never point at another
  -- tenant's role even if its own tenant_id is set correctly.
  UNIQUE (tenant_id, id)
);

CREATE TABLE platform.role_permission (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL,
  role_id    uuid NOT NULL,
  permission text NOT NULL CHECK (permission ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
  UNIQUE (tenant_id, role_id, permission),
  FOREIGN KEY (tenant_id, role_id) REFERENCES platform.role (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE platform.user_role (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id   uuid NOT NULL, -- Keycloak `sub`
  role_id   uuid NOT NULL,
  scope     text NOT NULL CHECK (scope IN ('self', 'department', 'tenant')),
  UNIQUE (tenant_id, user_id, role_id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES platform.role (tenant_id, id) ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['role', 'role_permission', 'user_role'] LOOP
    EXECUTE format('ALTER TABLE platform.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE platform.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON platform.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
