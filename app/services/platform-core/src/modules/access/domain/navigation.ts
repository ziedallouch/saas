import type { Navigation, NavigationItemDef, NavStatus } from '@erp/contracts';

// The menu, composed server-side from entitlement ∩ permissions (Documentation §11):
//
//   no permission  → the item is absent — a junior employee never learns payroll exists
//   not entitled   → the item is 'locked' — greyed, with an upgrade prompt
//   both           → 'available'
// A module with no item left is absent; one whose items are all locked is 'locked'.
//
// The menu is a UX affordance, not a security boundary: every route still has its guards.

/** items must be ordered by module code, then position. */
export function composeMenu(items: NavigationItemDef[], features: string[], permissions: string[]): Navigation {
  const modules: Navigation['modules'] = [];
  for (const r of items) {
    if (!permissions.includes(r.permission)) continue;
    const status: NavStatus = features.includes(r.feature) ? 'available' : 'locked';
    let mod = modules.at(-1); // items are ordered by module, so a new code starts a new module
    if (!mod || mod.code !== r.module) {
      mod = { code: r.module, label: r.moduleLabel, status: 'locked', items: [] };
      modules.push(mod);
    }
    mod.items.push({ code: r.code, label: r.label, route: r.route, status });
    if (status === 'available') mod.status = 'available';
  }
  return { modules };
}
