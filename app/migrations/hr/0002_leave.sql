-- HR slice 2 (feature hr.leave): leave types, leave requests and their decisions. Balances are computed
-- from the requests (allowance = annual_days per calendar year), never stored. Same rules as 0001:
-- tenant_id on every row, composite FKs to UNIQUE (tenant_id, id), index led by tenant_id, RLS forced.

CREATE TABLE hr.leave_type (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES platform.tenant (id),
  name        text NOT NULL CHECK (btrim(name) <> ''),
  paid        boolean NOT NULL DEFAULT true,
  annual_days numeric(5,1) CHECK (annual_days > 0), -- NULL: no balance kept (sick, unpaid)
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE hr.leave_request (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES platform.tenant (id),
  employee_id   uuid NOT NULL,
  leave_type_id uuid NOT NULL,
  start_date    date NOT NULL,
  end_date      date NOT NULL,
  days          numeric(5,1) NOT NULL CHECK (days > 0), -- working days, computed by the application
  reason        text,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by    uuid, -- the decider's login `sub`
  decided_at    timestamptz,
  decision_note text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (end_date >= start_date),
  CHECK (date_part('year', start_date) = date_part('year', end_date)),
  -- A decision exists on approved/rejected, never on pending; a cancelled request keeps the decision
  -- it had (who approved leave that was later cancelled).
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CHECK (status NOT IN ('approved', 'rejected') OR decided_by IS NOT NULL),
  CHECK (status <> 'pending' OR (decided_by IS NULL AND decision_note IS NULL)),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr.employee (tenant_id, id),
  FOREIGN KEY (tenant_id, leave_type_id) REFERENCES hr.leave_type (tenant_id, id)
);
CREATE INDEX leave_request_employee ON hr.leave_request (tenant_id, employee_id, start_date);
CREATE INDEX leave_request_type ON hr.leave_request (tenant_id, leave_type_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['leave_type', 'leave_request'] LOOP
    EXECUTE format('ALTER TABLE hr.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE hr.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON hr.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
