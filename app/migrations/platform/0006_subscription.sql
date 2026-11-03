-- A tenant has one subscription (Documentation §5), pinned to the pack version it bought
-- (Q1 assumption: a published version never changes under a subscriber).
CREATE TABLE platform.subscription (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL UNIQUE REFERENCES platform.tenant (id),
  pack_version_id      uuid NOT NULL REFERENCES platform.pack_version (id),
  -- §13 lifecycle. Driven by billing webhooks later (Phase 5); 'active' until then.
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('trialing', 'active', 'past_due', 'canceled')),
  current_period_start timestamptz NOT NULL,
  current_period_end   timestamptz NOT NULL CHECK (current_period_end > current_period_start),
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id) -- target for the composite FK below, as in 0002_rbac
);

-- Every pack change, with what it cost or credited. What billing will invoice from, and
-- what a dispute is settled with: append-only (grants below).
CREATE TABLE platform.subscription_change (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL,
  subscription_id      uuid NOT NULL,
  from_pack_version_id uuid REFERENCES platform.pack_version (id), -- NULL on the first subscribe
  to_pack_version_id   uuid NOT NULL REFERENCES platform.pack_version (id),
  proration            numeric(12, 2) NOT NULL, -- > 0 charge, < 0 credit
  currency             char(3) NOT NULL,
  actor_id             text NOT NULL,
  at                   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, subscription_id) REFERENCES platform.subscription (tenant_id, id)
);
CREATE INDEX ON platform.subscription_change (tenant_id, at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subscription', 'subscription_change'] LOOP
    EXECUTE format('ALTER TABLE platform.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE platform.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON platform.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

REVOKE DELETE ON platform.subscription FROM erp_app;
REVOKE UPDATE, DELETE ON platform.subscription_change FROM erp_app;
