-- HR slice 1 (feature hr.employee): departments, employees, contracts, reporting lines.
-- MODULE_CONTRACT §2: tenant_id directly on every row, surrogate PKs, an index led by tenant_id,
-- RLS forced, and composite FKs (tenant_id, x_id) → UNIQUE (tenant_id, id), so a row can never
-- point at another tenant's row. No documents table yet: the export cannot carry bytea.

CREATE TABLE hr.department (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES platform.tenant (id),
  name       text NOT NULL CHECK (btrim(name) <> ''),
  parent_id  uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  -- Name unique among siblings; NULLS NOT DISTINCT so two roots cannot share a name either.
  UNIQUE NULLS NOT DISTINCT (tenant_id, parent_id, name),
  CHECK (parent_id <> id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES hr.department (tenant_id, id)
);

CREATE TABLE hr.employee (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES platform.tenant (id),
  user_id       uuid, -- Keycloak `sub` of the person's login, when they have one
  first_name    text NOT NULL CHECK (btrim(first_name) <> ''),
  last_name     text NOT NULL CHECK (btrim(last_name) <> ''),
  email         text NOT NULL,
  job_title     text,
  department_id uuid NOT NULL,
  manager_id    uuid,
  hire_date     date NOT NULL,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left')),
  left_on       date,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, user_id), -- NULLs are distinct: unique only when set
  CHECK (manager_id <> id),
  CHECK ((status = 'left') = (left_on IS NOT NULL)),
  CHECK (left_on >= hire_date),
  FOREIGN KEY (tenant_id, department_id) REFERENCES hr.department (tenant_id, id),
  FOREIGN KEY (tenant_id, manager_id) REFERENCES hr.employee (tenant_id, id)
);
CREATE INDEX employee_department ON hr.employee (tenant_id, department_id);
CREATE INDEX employee_manager ON hr.employee (tenant_id, manager_id);

CREATE TABLE hr.contract (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES platform.tenant (id),
  employee_id uuid NOT NULL,
  type        text NOT NULL CHECK (type IN ('permanent', 'fixed_term', 'internship', 'freelance')),
  start_date  date NOT NULL,
  end_date    date,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  CHECK (type <> 'fixed_term' OR end_date IS NOT NULL),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr.employee (tenant_id, id)
);
CREATE INDEX contract_employee ON hr.contract (tenant_id, employee_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['department', 'employee', 'contract'] LOOP
    EXECUTE format('ALTER TABLE hr.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE hr.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON hr.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
