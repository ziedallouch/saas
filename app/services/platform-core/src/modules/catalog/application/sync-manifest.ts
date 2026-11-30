import { ModuleManifest } from '@erp/contracts';
import { checkPrerequisites, ManifestError } from '../domain/manifest';
import type { CatalogKind, CatalogRepository } from './catalog.repository';

// The manifest migration step (Documentation §7b): syncs one module's manifest into the
// catalog at deploy, like a database migration. Run inside the caller's transaction, as
// erp_migrator (scripts/sync-manifests.ts), so a failed check leaves the catalog untouched.
//
//   - new features are registered and entitled to nobody: no pack is touched, ever
//   - a feature or permission missing from the manifest is deprecated, never deleted
//   - a deprecated one that reappears is reactivated
//   - prerequisites must exist, be active, and form no cycle — fail at deploy, not at subscription
//   - idempotent: the same manifest twice changes nothing

export interface SyncReport { module: string; added: string[]; deprecated: string[]; reactivated: string[] }

export async function syncManifest(repo: CatalogRepository, input: unknown): Promise<SyncReport> {
  const parsed = ModuleManifest.safeParse(input);
  if (!parsed.success) throw new ManifestError(parsed.error.issues.map((i) => i.message).join('; '));
  const m = parsed.data;
  // Two deploys syncing at once would interleave the checks below.
  await repo.lock();
  const moduleId = await repo.upsertModule(m.module, m.name);

  // Features and permissions follow the same rules.
  const sync = async (kind: CatalogKind, codes: string[], upsert: () => Promise<void>) => {
    const before = await repo.statuses(kind, moduleId);
    await upsert();
    const deprecated = await repo.deprecateMissing(kind, moduleId, codes);
    return {
      added: codes.filter((c) => !before.has(c)),
      deprecated,
      reactivated: codes.filter((c) => before.get(c) === 'deprecated'),
    };
  };
  const f = await sync('feature', m.features.map((x) => x.code), () => repo.upsertFeatures(moduleId, m.features));
  const p = await sync('permission', m.permissions, () => repo.upsertPermissions(moduleId, m.permissions));

  // The menu has no history: replace it, in manifest order.
  await repo.replaceNavigation(moduleId, m.navigation);

  // Default role templates: replaced like the menu. Tenants already created keep their copies
  // (shortcut: no propagation to existing tenants — nothing may list them yet, Q12).
  const taken = await repo.rolesTakenElsewhere(moduleId, m.roles.map((r) => r.name));
  if (taken.length) throw new ManifestError(`role names already declared: ${taken.map((t) => `${t.name} (${t.module})`).join(', ')}`);
  await repo.replaceSystemRoles(moduleId, m.roles.map((r) => ({ name: r.name, permissions: [...new Set(r.permissions)].sort() })));

  // Prerequisites: this module's edges are replaced by the manifest's, checked against the whole graph first.
  const graph = Object.fromEntries(m.features.map((x) => [x.code, x.requires]));
  const { status, others } = await repo.prerequisiteState(moduleId);
  checkPrerequisites(graph, status, others);
  await repo.replacePrerequisites(moduleId, graph);

  return {
    module: m.module,
    added: [...f.added, ...p.added],
    deprecated: [...f.deprecated, ...p.deprecated],
    reactivated: [...f.reactivated, ...p.reactivated],
  };
}
