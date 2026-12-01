-- The tenant's users (tenant users design): a mirror of each Keycloak login of the tenant, so
-- the list and its role assignments are one query and work while Keycloak is down. Keycloak
-- holds the login; this row holds who belongs to which tenant, under RLS like any tenant data.
CREATE TABLE platform.tenant_user (
  id         uuid PRIMARY KEY, -- Keycloak `sub`, globally unique
  tenant_id  uuid NOT NULL REFERENCES platform.tenant (id),
  email      text NOT NULL,
  first_name text NOT NULL,
  last_name  text NOT NULL,
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email),
  -- Target for user_role's composite FK, so an assignment never points at another tenant's user.
  UNIQUE (tenant_id, id)
);

ALTER TABLE platform.tenant_user ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.tenant_user FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON platform.tenant_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- A role goes only to a known user of the same tenant. NOT VALID: rows written before this
-- table existed (dev data) are backfilled by hand; every new row is checked.
ALTER TABLE platform.user_role ADD CONSTRAINT user_role_user_fk
  FOREIGN KEY (tenant_id, user_id) REFERENCES platform.tenant_user (tenant_id, id) ON DELETE CASCADE NOT VALID;
