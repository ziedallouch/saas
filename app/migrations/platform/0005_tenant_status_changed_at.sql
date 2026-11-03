-- When the tenant entered its current status. The soft-delete grace period (30–90 days
-- before hard delete) is counted from here.
ALTER TABLE platform.tenant ADD COLUMN status_changed_at timestamptz NOT NULL DEFAULT now();
