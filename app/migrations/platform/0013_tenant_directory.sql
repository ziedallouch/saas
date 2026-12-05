-- The staff portal's list of tenants. platform.tenant is FORCE ROW LEVEL SECURITY and no role
-- bypasses it, so no query can list tenants. This table holds only what the list shows (no
-- tenant data) and has no RLS: any erp_app connection can read every tenant's name and status,
-- which is the accepted cost. Only the staff route /admin/tenants reads it.
CREATE TABLE platform.tenant_directory (
  id         uuid PRIMARY KEY, -- no FK: written by the trigger below, in the tenant's own transaction
  name       text NOT NULL,
  status     text NOT NULL,
  created_at timestamptz NOT NULL
);

-- Runs as the caller (erp_app) in the same transaction as the tenant change: never out of step.
CREATE FUNCTION platform.sync_tenant_directory() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM platform.tenant_directory WHERE id = OLD.id;
    RETURN OLD;
  END IF;
  INSERT INTO platform.tenant_directory (id, name, status, created_at)
    VALUES (NEW.id, NEW.name, NEW.status, NEW.created_at)
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status;
  RETURN NEW;
END $$;

CREATE TRIGGER tenant_directory_sync AFTER INSERT OR UPDATE OR DELETE ON platform.tenant
  FOR EACH ROW EXECUTE FUNCTION platform.sync_tenant_directory();

-- Backfill: the owner is subject to RLS only while it is forced, so lift it for this one
-- statement, inside the migration's transaction.
ALTER TABLE platform.tenant NO FORCE ROW LEVEL SECURITY;
INSERT INTO platform.tenant_directory (id, name, status, created_at)
  SELECT id, name, status, created_at FROM platform.tenant;
ALTER TABLE platform.tenant FORCE ROW LEVEL SECURITY;
