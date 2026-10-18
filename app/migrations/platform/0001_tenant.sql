-- The tenant itself. isolation_mode is always 'shared' at launch; the column exists so
-- the dedicated tier is additive later (Task_Plan, decisions table).
CREATE TABLE platform.tenant (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL,
  isolation_mode text NOT NULL DEFAULT 'shared' CHECK (isolation_mode IN ('shared', 'dedicated')),
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'soft_deleted')),
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- A tenant sees only its own row. NULLIF because once app.tenant_id has been SET LOCAL
-- on a pooled connection, later transactions read it back as '' (not NULL), and
-- ''::uuid raises instead of denying.
ALTER TABLE platform.tenant ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.tenant FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON platform.tenant
  USING (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
