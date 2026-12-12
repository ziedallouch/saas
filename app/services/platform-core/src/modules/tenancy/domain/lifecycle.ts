import type { PlatformRole, TenantStatus } from '@erp/contracts';

// Staged lifecycle (Task_Plan decisions): active ⇄ suspended → soft_deleted, and a
// soft-deleted tenant can be restored to suspended during the grace period. Hard delete is
// a separate operation, not a status.
export const TRANSITIONS: Record<TenantStatus, TenantStatus[]> = {
  active: ['suspended'],
  suspended: ['active', 'soft_deleted'],
  soft_deleted: ['suspended'],
  provisioning: [], // only the provisioning command leaves it, never the API
};

export const canTransition = (from: TenantStatus, to: TenantStatus) => TRANSITIONS[from].includes(to);

// Documentation §11b: support-write suspends and reactivates; anything touching
// soft-delete is super-admin only.
export const rolesFor = (from: TenantStatus, to: TenantStatus): PlatformRole[] =>
  from === 'soft_deleted' || to === 'soft_deleted' ? ['super-admin'] : ['super-admin', 'support-write'];
