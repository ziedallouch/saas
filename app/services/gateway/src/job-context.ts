import { randomUUID } from 'node:crypto';
import { type ErpContext, ErpContextSchema, type Scope } from '@erp/contracts';
import { EntitlementUnavailable, type EntitlementResolver } from './entitlement';

// The scheduler's entitlement check (Server_Architecture §4.3): background jobs never pass
// the gateway, so before dispatching a job for a tenant the scheduler calls jobContext().
// Run only with the context it returns — the job then goes through the same
// @RequireFeature guard and RLS path as an HTTP request. There is no second code path.
//
// A skip is final for that tick: log the reason, do not retry (§4.3 step 2). A downgraded
// or suspended tenant's reports and invoices stop on the next tick.

export interface JobSpec {
  name: string;
  /** The module feature the job belongs to, e.g. 'hr.leave'. */
  feature: string;
  /** What the job declares it needs — the system principal gets these and nothing else. */
  permissions: string[];
}

export type JobDecision =
  | { run: true; ctx: ErpContext }
  | { run: false; reason: 'tenant_unknown' | 'tenant_inactive' | 'feature_not_entitled' | 'entitlement_unavailable' };

export async function jobContext(
  resolver: Pick<EntitlementResolver, 'resolve'>, job: JobSpec, tenantId: string, now = Date.now(),
): Promise<JobDecision> {
  const requestId = randomUUID();
  const subject = { userId: `system:job:${job.name}`, username: 'system' };
  let e;
  try {
    e = await resolver.resolve({ tenantId, userId: subject.userId, requestId });
  } catch (err) {
    // §5: "Scheduler cannot resolve entitlement → skip the job". Never run on a guess.
    if (err instanceof EntitlementUnavailable) return { run: false, reason: 'entitlement_unavailable' };
    throw err;
  }
  if (!e) return { run: false, reason: 'tenant_unknown' };
  if (e.status !== 'active') return { run: false, reason: 'tenant_inactive' };
  if (!e.features.includes(job.feature)) return { run: false, reason: 'feature_not_entitled' };

  // Jobs act tenant-wide: there is no employee or department to narrow the scope to.
  const scopes = Object.fromEntries(job.permissions.map((p) => [p, 'tenant' satisfies Scope]));
  // Parsed, not just built: a malformed permission in a job spec fails here, loudly.
  const ctx = ErpContextSchema.parse({
    v: 1, requestId, issuedAt: now, expiresAt: now + 30_000, subject,
    tenant: { tenantId, isolationMode: e.isolationMode, status: e.status, features: e.features, permissions: job.permissions, scopes },
  });
  return { run: true, ctx };
}
