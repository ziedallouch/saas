import { randomUUID } from 'node:crypto';
import type { Entitlement } from '@erp/contracts';
import { describe, expect, it } from 'vitest';
import { EntitlementUnavailable } from './entitlement';
import { jobContext, type JobSpec } from './job-context';

const job: JobSpec = { name: 'leave-reminder', feature: 'hr.leave', permissions: ['hr.leave.read'] };
const active: Entitlement = { features: ['hr.employee', 'hr.leave'], status: 'active', isolationMode: 'shared', packVersion: randomUUID() };
const resolving = (answer: Entitlement | null | Error) => ({
  resolve: async () => { if (answer instanceof Error) throw answer; return answer; },
});

describe('job entitlement check', () => {
  it('runs an entitled job for an active tenant, as a system principal with only its declared permissions', async () => {
    const t = randomUUID();
    const d = await jobContext(resolving(active), job, t);
    expect(d.run).toBe(true);
    if (!d.run) return;
    expect(d.ctx.subject.userId).toBe('system:job:leave-reminder');
    expect(d.ctx.tenant).toMatchObject({
      tenantId: t, features: active.features, permissions: ['hr.leave.read'], scopes: { 'hr.leave.read': 'tenant' },
    });
    expect(d.ctx.platform).toBeUndefined();
  });

  it('skips when the module was downgraded away, the tenant is not active, or unknown', async () => {
    const t = randomUUID();
    expect(await jobContext(resolving({ ...active, features: ['hr.employee'] }), job, t)).toEqual({ run: false, reason: 'feature_not_entitled' });
    expect(await jobContext(resolving({ ...active, status: 'suspended' }), job, t)).toEqual({ run: false, reason: 'tenant_inactive' });
    expect(await jobContext(resolving(null), job, t)).toEqual({ run: false, reason: 'tenant_unknown' });
  });

  it('skips, never runs, when the entitlement cannot be resolved', async () => {
    expect(await jobContext(resolving(new EntitlementUnavailable('down')), job, randomUUID()))
      .toEqual({ run: false, reason: 'entitlement_unavailable' });
  });

  it('a malformed permission in a job spec fails loudly instead of running', async () => {
    await expect(jobContext(resolving(active), { ...job, permissions: ['HR.leave'] }, randomUUID())).rejects.toThrow();
  });
});
