import { Inject, Injectable } from '@nestjs/common';
import type { ErpContext, PlatformRole, TenantStatus as Status } from '@erp/contracts';
import { TenantConnectionProvider } from '@erp/nest-platform';
import { EntitlementCache } from '../entitlement-cache';
import { apiError } from '../errors';

export interface Tenant {
  id: string;
  name: string;
  status: Status;
  isolationMode: string;
  statusChangedAt: Date;
  createdAt: Date;
}

const COLUMNS = `id, name, status, isolation_mode AS "isolationMode",
  status_changed_at AS "statusChangedAt", created_at AS "createdAt"`;

// Staged lifecycle (Task_Plan decisions): active ⇄ suspended → soft_deleted, and a
// soft-deleted tenant can be restored to suspended during the grace period. Hard delete is
// a separate operation, not a status.
const TRANSITIONS: Record<Status, Status[]> = {
  active: ['suspended'],
  suspended: ['active', 'soft_deleted'],
  soft_deleted: ['suspended'],
};

// Documentation §11b: support-write suspends and reactivates; anything touching
// soft-delete is super-admin only.
const rolesFor = (from: Status, to: Status): PlatformRole[] =>
  from === 'soft_deleted' || to === 'soft_deleted' ? ['super-admin'] : ['super-admin', 'support-write'];

export function requirePlatformRole(ctx: ErpContext, roles: PlatformRole[]) {
  if (!ctx.platform?.roles.some((r) => roles.includes(r))) {
    throw apiError(403, 'PERMISSION_DENIED', `requires one of: ${roles.join(', ')}`);
  }
}

@Injectable()
export class TenantService {
  constructor(
    @Inject(TenantConnectionProvider) private readonly db: TenantConnectionProvider,
    @Inject(EntitlementCache) private readonly cache: EntitlementCache,
  ) {}

  /** The context's own tenant, or the admin target. RLS returns exactly that row. */
  async get(ctx: ErpContext): Promise<Tenant> {
    const row = await this.db.run(ctx, async (c) => (await c.query(`SELECT ${COLUMNS} FROM platform.tenant`)).rows[0]);
    if (!row) throw apiError(404, 'NOT_FOUND', 'tenant not found');
    return row;
  }

  async create(ctx: ErpContext, name: string): Promise<Tenant> {
    requirePlatformRole(ctx, ['super-admin']);
    const id = await this.db.createTenant(ctx, name);
    return this.get({ ...ctx, platform: { ...ctx.platform!, actingOnTenantId: id } });
  }

  async setStatus(ctx: ErpContext, to: Status): Promise<Tenant> {
    const out = await this.db.run(ctx, async (c) => {
      // FOR UPDATE: two concurrent transitions must not both pass the check below.
      const from: Status = (await c.query('SELECT status FROM platform.tenant FOR UPDATE')).rows[0].status;
      requirePlatformRole(ctx, rolesFor(from, to));
      if (!TRANSITIONS[from].includes(to)) throw apiError(409, 'CONFLICT', `cannot go from ${from} to ${to}`);
      const { rows } = await c.query(
        `UPDATE platform.tenant SET status = $1, status_changed_at = now() RETURNING ${COLUMNS}`,
        [to],
      );
      return rows[0];
    });
    await this.cache.bust(ctx); // status is part of the cached entitlement
    return out;
  }
}
