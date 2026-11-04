import type { AccessAudit, TenantConnectionProvider } from '@erp/nest-platform';

/**
 * Records permission denials in platform.security_event (migration 0009), under RLS for the
 * denied user's tenant. A platform context has no tenant to file it under; the guard's log
 * line is its record.
 */
export const securityAudit = (db: TenantConnectionProvider): AccessAudit => ({
  async permissionDenied(ctx, permission) {
    if (!ctx.tenant) return;
    await db.run(ctx, (c) => c.query(
      `INSERT INTO platform.security_event (tenant_id, kind, actor_id, request_id, detail)
       VALUES (current_setting('app.tenant_id')::uuid, 'permission_denied', $1, $2, $3)`,
      [ctx.subject.userId, ctx.requestId, JSON.stringify({ permission })],
    ));
  },
});
