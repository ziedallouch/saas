-- HR slice 3, step 2 (feature hr.planning): the hours an employee is expected to work. Design:
-- docs/superpowers/specs/2026-12-06-hr-attendance-planning-design.md. Planned hours are local wall time
-- ('HH:MM', an end before its start runs into the next day), kept as jsonb ranges validated by the application:
--   [{"start": "08:00", "end": "12:00"}, {"start": "13:00", "end": "17:00"}]   ([] = not working)
-- Confirming a week snapshots each employee's 7 days into hr.planning_week, so later pattern or assignment
-- changes never touch a confirmed week. Same rules as 0001: tenant_id on every row, composite FKs, RLS forced.

-- The department's manager: confirms and overrides planning for the department and every department below it.
-- Its own table, not a column on hr.department: employee → department already exists, and the reverse FK would
-- close a cycle that tenantTables (export, hard delete) refuses.
CREATE TABLE hr.department_manager (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES platform.tenant (id),
  department_id uuid NOT NULL,
  employee_id   uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, department_id),
  FOREIGN KEY (tenant_id, department_id) REFERENCES hr.department (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr.employee (tenant_id, id)
);
CREATE INDEX department_manager_employee ON hr.department_manager (tenant_id, employee_id);

-- A company-wide weekly pattern: `week` holds 7 range lists, Monday first.
CREATE TABLE hr.work_pattern (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES platform.tenant (id),
  name       text NOT NULL CHECK (btrim(name) <> ''),
  week       jsonb NOT NULL CHECK (jsonb_typeof(week) = 'array' AND jsonb_array_length(week) = 7),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name)
);

-- The employee follows the pattern from start_date until their next assignment; a NULL pattern: none planned.
CREATE TABLE hr.pattern_assignment (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES platform.tenant (id),
  employee_id uuid NOT NULL,
  pattern_id  uuid,
  start_date  date NOT NULL,
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, employee_id, start_date),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr.employee (tenant_id, id),
  FOREIGN KEY (tenant_id, pattern_id) REFERENCES hr.work_pattern (tenant_id, id)
);
CREATE INDEX pattern_assignment_pattern ON hr.pattern_assignment (tenant_id, pattern_id);

-- One day planned differently from the pattern.
CREATE TABLE hr.planning_override (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES platform.tenant (id),
  employee_id uuid NOT NULL,
  day         date NOT NULL,
  ranges      jsonb NOT NULL CHECK (jsonb_typeof(ranges) = 'array'),
  note        text,
  updated_by  uuid NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, employee_id, day),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr.employee (tenant_id, id)
);

-- A confirmed week of one employee: the 7 days as they were planned, in the zone they were planned in.
CREATE TABLE hr.planning_week (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES platform.tenant (id),
  employee_id  uuid NOT NULL,
  week_start   date NOT NULL CHECK (extract(isodow FROM week_start) = 1),
  days         jsonb NOT NULL CHECK (jsonb_typeof(days) = 'array' AND jsonb_array_length(days) = 7),
  timezone     text NOT NULL,
  confirmed_by uuid NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, employee_id, week_start),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr.employee (tenant_id, id)
);

-- Who confirmed, reopened or overrode a locked week, and when. Append-only for the application.
CREATE TABLE hr.planning_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES platform.tenant (id),
  employee_id uuid NOT NULL,
  week_start  date NOT NULL,
  action      text NOT NULL CHECK (action IN ('confirm', 'reopen', 'override')),
  day         date, -- the overridden day
  by_user     uuid NOT NULL,
  at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr.employee (tenant_id, id)
);
CREATE INDEX planning_log_employee ON hr.planning_log (tenant_id, employee_id, week_start);
REVOKE UPDATE, DELETE ON hr.planning_log FROM erp_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['department_manager', 'work_pattern', 'pattern_assignment', 'planning_override', 'planning_week', 'planning_log'] LOOP
    EXECUTE format('ALTER TABLE hr.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE hr.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON hr.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
