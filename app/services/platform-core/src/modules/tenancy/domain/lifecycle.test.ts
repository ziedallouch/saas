import { describe, expect, it } from 'vitest';
import { canTransition, rolesFor } from './lifecycle';

describe('tenant lifecycle', () => {
  it('allows only listed lifecycle transitions', () => {
    expect(canTransition('active', 'soft_deleted')).toBe(false);
    expect(canTransition('suspended', 'soft_deleted')).toBe(true);
    expect(canTransition('soft_deleted', 'suspended')).toBe(true);
    expect(canTransition('soft_deleted', 'active')).toBe(false);
    expect(canTransition('suspended', 'suspended')).toBe(false);
  });

  it('anything touching soft-delete is super-admin only', () => {
    expect(rolesFor('active', 'suspended')).toEqual(['super-admin', 'support-write']);
    expect(rolesFor('suspended', 'soft_deleted')).toEqual(['super-admin']);
    expect(rolesFor('soft_deleted', 'suspended')).toEqual(['super-admin']);
  });
});
