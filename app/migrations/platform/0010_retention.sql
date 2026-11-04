-- Hard delete keeps what the law requires (Documentation §9 "Statutory retention", QUESTIONS
-- Q8): a per-table rule, not one switch. A tenant-scoped table marked with the comment
-- 'erp:retain' has its rows copied here before the tenant is deleted.
--
-- No tenant_id column on purpose: tenantTables() enumerates tables by that column, and this
-- store must never be swept by the hard delete it serves. The app has no access at all.
CREATE TABLE platform.retained_record (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_tenant_id uuid NOT NULL, -- no FK: the tenant is gone
  source_table     text NOT NULL,
  row              jsonb NOT NULL,
  retained_at      timestamptz NOT NULL DEFAULT now()
  -- shortcut: no retain_until — the period is Q8's answer (commonly 7–10 years, not assumed).
);
CREATE INDEX ON platform.retained_record (source_tenant_id);
REVOKE ALL ON platform.retained_record FROM erp_app;

-- Assumed until Q8 is answered: the money trail (prorations charged or credited) is kept.
COMMENT ON TABLE platform.subscription_change IS 'erp:retain';
