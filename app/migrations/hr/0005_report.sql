-- HR slice 3, step 3: tenant holidays and the lateness grace. Design:
-- docs/superpowers/specs/2026-12-06-hr-attendance-planning-design.md. Overtime, lateness and absence are
-- computed on read, never stored. Same rules as 0001: tenant_id on every row, RLS forced.

-- One holiday per date; a holiday plans no work and is not counted in new leave requests.
CREATE TABLE hr.holiday (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES platform.tenant (id),
  day        date NOT NULL,
  name       text NOT NULL CHECK (btrim(name) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, day)
);

-- A clock-in up to this many minutes after the planned start is not late (nor a clock-out as much before the end).
ALTER TABLE hr.settings ADD COLUMN late_grace_minutes integer NOT NULL DEFAULT 5 CHECK (late_grace_minutes BETWEEN 0 AND 120);

ALTER TABLE hr.holiday ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr.holiday FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON hr.holiday
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
