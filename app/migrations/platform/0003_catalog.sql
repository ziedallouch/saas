-- The catalog: modules, features (the unit sold), packs. Global, not tenant-scoped, so no
-- tenant_id and no RLS. Rules from ERP_SaaS_Documentation §5, §7b, and QUESTIONS Q1
-- (assumed: packs are versioned, a subscription pins a version, a published version is frozen).

CREATE TABLE platform.module (
  id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_]*$'),
  name text NOT NULL
);

CREATE TABLE platform.feature (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_id  uuid NOT NULL REFERENCES platform.module (id),
  code       text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
  name       text NOT NULL,
  -- Never hard-deleted: subscriptions and invoices reference it. Removal = deprecated.
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deprecated')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform.feature_prerequisite (
  feature_id          uuid NOT NULL REFERENCES platform.feature (id),
  requires_feature_id uuid NOT NULL REFERENCES platform.feature (id),
  PRIMARY KEY (feature_id, requires_feature_id),
  CHECK (feature_id <> requires_feature_id)
);

-- A pack is the stable identity ("Growth"); what is sold is a version of it.
CREATE TABLE platform.pack (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code       text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_]*$'),
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform.pack_version (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pack_id       uuid NOT NULL REFERENCES platform.pack (id),
  version       int NOT NULL CHECK (version > 0),
  price         numeric(12, 2) CHECK (price >= 0), -- NULL until a pricing-admin sets it
  currency      char(3) CHECK (currency ~ '^[A-Z]{3}$'),
  billing_cycle text NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly')),
  published_at  timestamptz, -- NULL = draft. Once set, the version is frozen.
  UNIQUE (pack_id, version),
  CHECK (published_at IS NULL OR (price IS NOT NULL AND currency IS NOT NULL))
);

CREATE TABLE platform.pack_feature (
  pack_version_id uuid NOT NULL REFERENCES platform.pack_version (id),
  feature_id      uuid NOT NULL REFERENCES platform.feature (id),
  PRIMARY KEY (pack_version_id, feature_id)
);
CREATE INDEX ON platform.pack_feature (feature_id); -- "which packs include X", unassigned view

-- Who, when, before/after, and how many tenants it touched. Append-only (grants below).
CREATE TABLE platform.pack_change_audit (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id         text NOT NULL, -- Keycloak `sub` of the platform user
  pack_id          uuid NOT NULL REFERENCES platform.pack (id),
  pack_version_id  uuid REFERENCES platform.pack_version (id),
  action           text NOT NULL,
  before           jsonb,
  after            jsonb,
  tenants_affected int NOT NULL CHECK (tenants_affected >= 0),
  at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON platform.pack_change_audit (pack_id, at);

-- A published version is what subscribers bought: its price and composition never change.
-- Publishing a draft is the one update allowed: OLD.published_at is still NULL then.
CREATE FUNCTION platform.refuse_published_version_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'pack version % is published and cannot change', OLD.id;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE FUNCTION platform.refuse_published_composition_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Both sides: an update could move a row out of, or into, a published version.
  IF EXISTS (SELECT 1 FROM platform.pack_version
             WHERE published_at IS NOT NULL
               AND id IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.pack_version_id END,
                          CASE WHEN TG_OP <> 'DELETE' THEN NEW.pack_version_id END)) THEN
    RAISE EXCEPTION 'pack version is published and its features cannot change';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE TRIGGER frozen BEFORE UPDATE OR DELETE ON platform.pack_version
  FOR EACH ROW EXECUTE FUNCTION platform.refuse_published_version_change();
CREATE TRIGGER frozen BEFORE INSERT OR UPDATE OR DELETE ON platform.pack_feature
  FOR EACH ROW EXECUTE FUNCTION platform.refuse_published_composition_change();

-- The schema's default privileges gave erp_app full DML; narrow it where the rules say so.
REVOKE DELETE ON platform.module, platform.feature, platform.pack FROM erp_app;
REVOKE UPDATE, DELETE ON platform.pack_change_audit FROM erp_app;
