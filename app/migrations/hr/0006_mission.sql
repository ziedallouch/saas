-- HR feature hr.mission: mission orders (an employee sent somewhere for work), approved through the
-- workflow engine (document type hr.mission). A first, small form: where, why, when. Same rules as 0001:
-- tenant_id on every row, composite FK to UNIQUE (tenant_id, id), index led by tenant_id, RLS forced.

CREATE TABLE hr.mission_order (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES platform.tenant (id),
  employee_id   uuid NOT NULL,
  destination   text NOT NULL CHECK (btrim(destination) <> ''),
  purpose       text NOT NULL CHECK (btrim(purpose) <> ''),
  start_date    date NOT NULL,
  end_date      date NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by    uuid, -- the final decider's login `sub`
  decided_at    timestamptz,
  decision_note text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (end_date >= start_date),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CHECK (status NOT IN ('approved', 'rejected') OR decided_by IS NOT NULL),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr.employee (tenant_id, id)
);
CREATE INDEX mission_order_employee ON hr.mission_order (tenant_id, employee_id, start_date);

ALTER TABLE hr.mission_order ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr.mission_order FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON hr.mission_order
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
