import { Controller, Get, Inject, Injectable } from '@nestjs/common';
import type { ErpContext, Navigation, NavStatus } from '@erp/contracts';
import { currentContext } from '@erp/nest-platform';
import { Pool } from 'pg';
import { apiError } from '../shared/errors';

// GET /me/navigation (Documentation §11; the gateway serves it as /api/me/navigation):
// the menu composed server-side from entitlement ∩ permissions, read from the envelope.
//
//   no permission  → the item is absent — a junior employee never learns payroll exists
//   not entitled   → the item is 'locked' — greyed, with an upgrade prompt
//   both           → 'available'
// A module with no item left is absent; one whose items are all locked is 'locked'.
//
// Items must name a feature of their own manifest, so a feature dropped from a manifest
// takes its items with it on the next sync.
//
// The menu is a UX affordance, not a security boundary: every route still has its guards.

@Injectable()
export class NavigationService {
  constructor(@Inject(Pool) private readonly db: Pool) {}

  async forCaller(ctx: ErpContext): Promise<Navigation> {
    const tenant = ctx.tenant;
    if (!tenant) throw apiError(403, 'PERMISSION_DENIED', 'the tenant menu needs a tenant context');
    // Global catalog tables: read from the pool, like the catalog module.
    const { rows } = await this.db.query(`
      SELECT m.code AS module, m.name AS "moduleLabel", n.code, n.label, n.route, n.permission, f.code AS feature
      FROM platform.navigation_item n
      JOIN platform.module m ON m.id = n.module_id
      JOIN platform.feature f ON f.id = n.feature_id
      ORDER BY m.code, n.position`);

    const modules: Navigation['modules'] = [];
    for (const r of rows) {
      if (!tenant.permissions.includes(r.permission)) continue;
      const status: NavStatus = tenant.features.includes(r.feature) ? 'available' : 'locked';
      let mod = modules.at(-1); // rows are ordered by module, so a new code starts a new module
      if (!mod || mod.code !== r.module) {
        mod = { code: r.module, label: r.moduleLabel, status: 'locked', items: [] };
        modules.push(mod);
      }
      mod.items.push({ code: r.code, label: r.label, route: r.route, status });
      if (status === 'available') mod.status = 'available';
    }
    return { modules };
  }
}

@Controller('me')
export class NavigationController {
  constructor(@Inject(NavigationService) private readonly nav: NavigationService) {}

  @Get('navigation')
  mine() {
    return this.nav.forCaller(currentContext());
  }
}
