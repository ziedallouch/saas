-- The permissions each module declares in its manifest (Documentation §7b), so tenant roles
-- are composed from a known list. Global, like the rest of the catalog: no tenant_id.
CREATE TABLE platform.permission (
  code       text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
  module_id  uuid NOT NULL REFERENCES platform.module (id),
  -- Removed from the manifest = deprecated, never deleted: tenant roles may still hold it
  -- (soft-lock principle, §10 — tenant configuration is never stripped).
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deprecated')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON platform.permission (module_id);

REVOKE DELETE ON platform.permission FROM erp_app;
