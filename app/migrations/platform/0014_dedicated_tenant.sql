-- Where a dedicated tenant's data lives: its own database on a named server. Shared tenants keep NULLs.
ALTER TABLE platform.tenant ADD COLUMN db_server text, ADD COLUMN db_name text;
ALTER TABLE platform.tenant ADD CONSTRAINT tenant_db_location_check
  CHECK ((isolation_mode = 'shared') = (db_server IS NULL AND db_name IS NULL));
ALTER TABLE platform.tenant ADD CONSTRAINT tenant_db_name_key UNIQUE (db_name);

-- 'provisioning': a dedicated tenant whose database is not ready yet. Only the provisioning command leaves it.
ALTER TABLE platform.tenant DROP CONSTRAINT tenant_status_check;
ALTER TABLE platform.tenant ADD CONSTRAINT tenant_status_check
  CHECK (status IN ('active', 'suspended', 'soft_deleted', 'provisioning'));

ALTER TABLE platform.tenant_directory
  ADD COLUMN isolation_mode text NOT NULL DEFAULT 'shared',
  ADD COLUMN db_server text,
  ADD COLUMN db_name text;

CREATE OR REPLACE FUNCTION platform.sync_tenant_directory() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM platform.tenant_directory WHERE id = OLD.id;
    RETURN OLD;
  END IF;
  INSERT INTO platform.tenant_directory (id, name, status, created_at, isolation_mode, db_server, db_name)
    VALUES (NEW.id, NEW.name, NEW.status, NEW.created_at, NEW.isolation_mode, NEW.db_server, NEW.db_name)
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status,
      isolation_mode = EXCLUDED.isolation_mode, db_server = EXCLUDED.db_server, db_name = EXCLUDED.db_name;
  RETURN NEW;
END $$;
