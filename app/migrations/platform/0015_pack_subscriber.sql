-- Which tenant is on which pack version, readable across tenants: the staff Packs page counts
-- subscribers per version and moves them to the latest one. subscription is under RLS, so this is
-- its global mirror, like tenant_directory: no RLS, any erp_app connection can read who is on which
-- version, which is the accepted cost. Only the staff pack routes read it.
CREATE TABLE platform.pack_subscriber (
  -- The tenant. Not named tenant_id, which marks RLS-scoped tenant data (as in tenant_directory).
  -- No FK: written by the trigger below, in the subscription's own transaction.
  id              uuid PRIMARY KEY,
  pack_version_id uuid NOT NULL REFERENCES platform.pack_version (id)
);
CREATE INDEX pack_subscriber_version ON platform.pack_subscriber (pack_version_id);

-- Runs as the caller (erp_app) in the same transaction as the subscription change: never out of step.
-- A canceled subscription subscribes to nothing.
CREATE FUNCTION platform.sync_pack_subscriber() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM platform.pack_subscriber WHERE id = OLD.tenant_id;
  ELSIF NEW.status = 'canceled' THEN
    DELETE FROM platform.pack_subscriber WHERE id = NEW.tenant_id;
  ELSE
    INSERT INTO platform.pack_subscriber (id, pack_version_id) VALUES (NEW.tenant_id, NEW.pack_version_id)
      ON CONFLICT (id) DO UPDATE SET pack_version_id = EXCLUDED.pack_version_id;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER pack_subscriber_sync AFTER INSERT OR UPDATE OR DELETE ON platform.subscription
  FOR EACH ROW EXECUTE FUNCTION platform.sync_pack_subscriber();

-- Backfill, as in 0013: lift the forced RLS for this one statement, inside the migration's transaction.
ALTER TABLE platform.subscription NO FORCE ROW LEVEL SECURITY;
INSERT INTO platform.pack_subscriber (id, pack_version_id)
  SELECT tenant_id, pack_version_id FROM platform.subscription WHERE status <> 'canceled';
ALTER TABLE platform.subscription FORCE ROW LEVEL SECURITY;
