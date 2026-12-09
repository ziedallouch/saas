-- Approval workflow engine: definitions with published versions, per-department assignments, and the
-- requests running through them with their decision history. Same rules as hr/0001: tenant_id on every
-- row, composite FKs to UNIQUE (tenant_id, id), index led by tenant_id, RLS forced.

CREATE TABLE workflow.definition (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES platform.tenant (id),
  document_type text NOT NULL,
  name          text NOT NULL CHECK (btrim(name) <> ''),
  draft         jsonb, -- the graph being edited, NULL when there is none
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, document_type, name)
);

CREATE TABLE workflow.version (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES platform.tenant (id),
  definition_id uuid NOT NULL,
  number        int NOT NULL CHECK (number > 0),
  graph         jsonb NOT NULL,
  published_at  timestamptz NOT NULL DEFAULT now(),
  published_by  uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, definition_id, number),
  FOREIGN KEY (tenant_id, definition_id) REFERENCES workflow.definition (tenant_id, id)
);

-- department_id has no FK: hr is another module, and a dangling department is ignored by resolution.
CREATE TABLE workflow.assignment (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES platform.tenant (id),
  document_type text NOT NULL,
  department_id uuid, -- NULL: the tenant-wide default for the document type
  definition_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE NULLS NOT DISTINCT (tenant_id, document_type, department_id),
  FOREIGN KEY (tenant_id, definition_id) REFERENCES workflow.definition (tenant_id, id)
);
CREATE INDEX assignment_definition ON workflow.assignment (tenant_id, definition_id);

CREATE TABLE workflow.request (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES platform.tenant (id),
  document_type         text NOT NULL,
  document_id           uuid NOT NULL,
  version_id            uuid NOT NULL,
  requester_employee_id uuid NOT NULL,
  filed_by              uuid, -- the login that filed it, when not the requester
  status                text NOT NULL CHECK (status IN ('in_progress', 'returned', 'approved', 'refused', 'withdrawn')),
  level                 text, -- the current level key, only while in progress
  returned_from         text,
  revision              int NOT NULL DEFAULT 0,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, document_type, document_id),
  CHECK ((status = 'in_progress') = (level IS NOT NULL)),
  FOREIGN KEY (tenant_id, version_id) REFERENCES workflow.version (tenant_id, id)
);
CREATE INDEX request_version ON workflow.request (tenant_id, version_id);
CREATE INDEX request_status ON workflow.request (tenant_id, status);

CREATE TABLE workflow.decision (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES platform.tenant (id),
  request_id uuid NOT NULL,
  revision   int NOT NULL,
  level      text,
  state      text,
  action     text NOT NULL CHECK (action IN ('submit', 'resubmit', 'choose', 'withdraw', 'admin_return', 'admin_move', 'admin_cancel')),
  actor      uuid,
  comment    text,
  at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, request_id) REFERENCES workflow.request (tenant_id, id)
);
CREATE INDEX decision_request ON workflow.decision (tenant_id, request_id, at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['definition', 'version', 'assignment', 'request', 'decision'] LOOP
    EXECUTE format('ALTER TABLE workflow.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE workflow.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON workflow.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
