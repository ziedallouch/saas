-- Leave requests filed before the engine get a workflow.request on each tenant's "Default" hr.leave
-- workflow (the shape ensureDefault produces). Idempotent: existing definitions/requests are left alone.
-- Runs as the owner, and RLS is forced on it, so tenant context is set per tenant (transaction-local).
-- platform.tenant is itself tenant-scoped, so tenants are found from the leave table, with FORCE lifted for
-- that one read only. The ACCESS EXCLUSIVE lock hides the gap from everyone, and the migration is one transaction.
ALTER TABLE hr.leave_request NO FORCE ROW LEVEL SECURITY;
CREATE TEMP TABLE leave_tenant ON COMMIT DROP AS SELECT DISTINCT tenant_id FROM hr.leave_request;
ALTER TABLE hr.leave_request FORCE ROW LEVEL SECURITY;

DO $$
DECLARE
  tn uuid; def uuid; ver uuid; l record; req uuid; st text; at_ timestamptz;
  -- graph:begin
  g jsonb := '{"levels":[{"key":"l1","name":"Approval","sources":[{"kind":"direct_manager"},{"kind":"department_manager"},{"kind":"approve_permission"}],"states":[{"key":"approved","name":"Approved","fires":"any","comment":"optional","to":{"kind":"approved"}},{"key":"refused","name":"Refused","fires":"any","comment":"required","to":{"kind":"refused"}},{"key":"correct","name":"To correct","fires":"any","comment":"required","to":{"kind":"requester"}}]}],"settings":{"selfOnly":"escalate","fallback":null,"resubmit":"first","withdraw":"until_final"}}';
  -- graph:end
BEGIN
  FOR tn IN SELECT tenant_id FROM leave_tenant LOOP
    PERFORM set_config('app.tenant_id', tn::text, true);
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM hr.leave_request WHERE tenant_id = tn
      AND NOT EXISTS (SELECT 1 FROM workflow.request r WHERE r.tenant_id = tn AND r.document_type = 'hr.leave' AND r.document_id = hr.leave_request.id));

    INSERT INTO workflow.definition (tenant_id, document_type, name) VALUES (tn, 'hr.leave', 'Default')
      ON CONFLICT DO NOTHING;
    SELECT id INTO def FROM workflow.definition WHERE tenant_id = tn AND document_type = 'hr.leave' AND name = 'Default';
    INSERT INTO workflow.version (tenant_id, definition_id, number, graph)
      SELECT tn, def, 1, g WHERE NOT EXISTS (SELECT 1 FROM workflow.version WHERE tenant_id = tn AND definition_id = def);
    INSERT INTO workflow.assignment (tenant_id, document_type, department_id, definition_id) VALUES (tn, 'hr.leave', NULL, def)
      ON CONFLICT DO NOTHING;
    -- the latest version, so a Default that was edited and republished keeps what it has
    SELECT id INTO ver FROM workflow.version WHERE tenant_id = tn AND definition_id = def ORDER BY number DESC LIMIT 1;

    FOR l IN SELECT * FROM hr.leave_request lr WHERE lr.tenant_id = tn
        AND NOT EXISTS (SELECT 1 FROM workflow.request r WHERE r.tenant_id = tn AND r.document_type = 'hr.leave' AND r.document_id = lr.id)
        ORDER BY lr.created_at, lr.id LOOP
      st := CASE l.status WHEN 'pending' THEN 'in_progress' WHEN 'approved' THEN 'approved'
                          WHEN 'rejected' THEN 'refused' ELSE 'withdrawn' END;
      at_ := coalesce(l.decided_at, l.created_at);
      -- hr.leave_request has no creator column, so filed_by stays NULL
      INSERT INTO workflow.request (tenant_id, document_type, document_id, version_id, requester_employee_id,
                                    status, level, revision, created_at, updated_at)
        VALUES (tn, 'hr.leave', l.id, ver, l.employee_id, st,
                CASE WHEN st = 'in_progress' THEN 'l1' END,
                CASE WHEN st = 'in_progress' THEN 0 ELSE 1 END,
                l.created_at, CASE WHEN st = 'in_progress' THEN l.created_at ELSE at_ END)
        RETURNING id INTO req;
      INSERT INTO workflow.decision (tenant_id, request_id, revision, level, action, at)
        VALUES (tn, req, 0, 'l1', 'submit', l.created_at);
      IF st = 'withdrawn' THEN
        INSERT INTO workflow.decision (tenant_id, request_id, revision, action, at) VALUES (tn, req, 0, 'withdraw', at_);
      ELSIF st <> 'in_progress' THEN
        INSERT INTO workflow.decision (tenant_id, request_id, revision, level, state, action, actor, comment, at)
          VALUES (tn, req, 0, 'l1', st, 'choose', l.decided_by, l.decision_note, at_);
      END IF;
    END LOOP;
  END LOOP;
END $$;
