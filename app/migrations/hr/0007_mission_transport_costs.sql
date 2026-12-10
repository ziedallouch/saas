-- Mission orders: how the employee travels and what the mission is expected to cost. Costs are estimates
-- entered with the request, each optional, all in the mission's one currency.

ALTER TABLE hr.mission_order
  ADD COLUMN transport_mode text NOT NULL DEFAULT 'other'
    CHECK (transport_mode IN ('company_car', 'personal_car', 'train', 'bus', 'plane', 'taxi', 'other')),
  ADD COLUMN currency text NOT NULL DEFAULT 'TND' CHECK (currency ~ '^[A-Z]{3}$'),
  ADD COLUMN cost_transport numeric(12,2) CHECK (cost_transport >= 0),
  ADD COLUMN cost_accommodation numeric(12,2) CHECK (cost_accommodation >= 0),
  ADD COLUMN cost_meals numeric(12,2) CHECK (cost_meals >= 0),
  ADD COLUMN cost_other numeric(12,2) CHECK (cost_other >= 0);
-- Existing rows keep 'other'; new ones always name their mode.
ALTER TABLE hr.mission_order ALTER COLUMN transport_mode DROP DEFAULT;
