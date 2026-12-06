-- HR slice 3, step 1 (feature hr.attendance): presence. Design: docs/superpowers/specs/2026-12-06-hr-attendance-planning-design.md.
-- Punches are instants (timestamptz); each entry snapshots the IANA zone and the local work date at clock-in,
-- so a later zone change never moves history. Zone names are validated by the application (a CHECK cannot
-- consult the zone database). Same rules as 0001: tenant_id on every row, composite FKs, RLS forced.

-- One row per tenant; no row means the defaults.
CREATE TABLE hr.settings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL UNIQUE REFERENCES platform.tenant (id),
  timezone         text NOT NULL DEFAULT 'Africa/Tunis',
  require_location boolean NOT NULL DEFAULT false,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- NULL: the tenant's default zone.
ALTER TABLE hr.employee ADD COLUMN timezone text CHECK (btrim(timezone) <> '');

CREATE TABLE hr.attendance_entry (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES platform.tenant (id),
  employee_id   uuid NOT NULL,
  clock_in      timestamptz NOT NULL,
  clock_out     timestamptz, -- NULL while the employee is clocked in
  timezone      text NOT NULL, -- the employee's zone at clock-in
  work_date     date NOT NULL, -- clock_in's local date in `timezone`, set by the application
  source        text NOT NULL CHECK (source IN ('clock', 'manual')), -- manual: entered or corrected by a manager
  note          text,
  -- Where each punch came from (personal data: shown to the employee and to who may correct the entry).
  in_ip         inet,
  in_latitude   numeric(9,6) CHECK (in_latitude BETWEEN -90 AND 90),
  in_longitude  numeric(9,6) CHECK (in_longitude BETWEEN -180 AND 180),
  in_accuracy   numeric(8,1) CHECK (in_accuracy >= 0), -- metres
  out_ip        inet,
  out_latitude  numeric(9,6) CHECK (out_latitude BETWEEN -90 AND 90),
  out_longitude numeric(9,6) CHECK (out_longitude BETWEEN -180 AND 180),
  out_accuracy  numeric(8,1) CHECK (out_accuracy >= 0),
  created_by    uuid NOT NULL, -- login `sub`
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid,
  updated_at    timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (clock_out > clock_in AND clock_out - clock_in <= interval '24 hours'),
  CHECK ((in_latitude IS NULL) = (in_longitude IS NULL) AND (out_latitude IS NULL) = (out_longitude IS NULL)),
  CHECK ((updated_by IS NULL) = (updated_at IS NULL)),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr.employee (tenant_id, id)
);
CREATE INDEX attendance_entry_employee ON hr.attendance_entry (tenant_id, employee_id, clock_in);
-- At most one open entry per employee. Overlaps between closed entries are refused by the application
-- under a lock on the employee row (an exclusion constraint would need btree_gist).
CREATE UNIQUE INDEX attendance_entry_open ON hr.attendance_entry (tenant_id, employee_id) WHERE clock_out IS NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['settings', 'attendance_entry'] LOOP
    EXECUTE format('ALTER TABLE hr.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE hr.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON hr.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
