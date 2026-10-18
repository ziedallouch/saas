import { describe, expect, it } from 'vitest';
import { ErpContextSchema, PERMISSION_PATTERN } from './index';

const base = {
  v: 1,
  requestId: 'r1',
  issuedAt: 1000,
  expiresAt: 31000,
  subject: { userId: 'u1', username: 'alice' },
};
const tenant = {
  tenantId: '00000000-0000-0000-0000-00000000000a',
  isolationMode: 'shared',
  status: 'active',
  features: ['hr.employee'],
  permissions: ['hr.employee.read'],
  scopes: { 'hr.employee.read': 'tenant' },
};
const platform = { roles: ['support'] };

describe('ErpContextSchema', () => {
  it('accepts a tenant context', () => {
    expect(ErpContextSchema.safeParse({ ...base, tenant }).success).toBe(true);
  });
  it('accepts a platform context', () => {
    expect(ErpContextSchema.safeParse({ ...base, platform }).success).toBe(true);
  });
  it('rejects both tenant and platform', () => {
    expect(ErpContextSchema.safeParse({ ...base, tenant, platform }).success).toBe(false);
  });
  it('rejects neither', () => {
    expect(ErpContextSchema.safeParse(base).success).toBe(false);
  });
  it('rejects an unknown version', () => {
    expect(ErpContextSchema.safeParse({ ...base, v: 2, tenant }).success).toBe(false);
  });
  it('rejects unknown fields instead of passing them through', () => {
    expect(ErpContextSchema.safeParse({ ...base, tenant: { ...tenant, bypass: true } }).success).toBe(false);
  });
});

describe('permission format', () => {
  it.each(['hr.employee.read', 'hr.leave_request.approve'])('accepts %s', (p) => {
    expect(PERMISSION_PATTERN.test(p)).toBe(true);
  });
  it.each(['hr.employee', 'HR.employee.read', 'hr:employee:read', 'hr.employee.read.all'])('rejects %s', (p) => {
    expect(PERMISSION_PATTERN.test(p)).toBe(false);
  });
});
