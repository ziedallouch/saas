import type { CatalogModule, FeatureRef, ModuleManifest, NavigationItemDef, SystemRoleDef, TxHandle } from '@erp/contracts';
import { and, asc, eq, inArray, ne, notInArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { alias } from 'drizzle-orm/pg-core';
import type { Provider } from '@nestjs/common';
import { type Client, Pool, type PoolClient } from 'pg';
import { type Db, dbOf, dbOfPool } from '../../../shared/infrastructure/db';
import { CATALOG_REPOSITORY, type CatalogKind, type CatalogRepository } from '../application/catalog.repository';
import { syncManifest } from '../application/sync-manifest';
import type { FeatureStatus, PrerequisiteGraph } from '../domain/manifest';
import { feature, featurePrerequisite, module, navigationItem, permission, systemRole } from './schema';

// The catalog is global (migration platform/0003): no tenant_id, no RLS, so it is read straight
// from the erp_app pool, not through TenantConnectionProvider. No app.tenant_id is set there, so
// any tenant-scoped table read on that path returns nothing — fail closed. erp_app cannot write
// these tables; only the deploy step (erp_migrator) syncs them.

const requires = alias(feature, 'requires');
const table = { feature, permission } as const;

export class DrizzleCatalogRepository implements CatalogRepository {
  constructor(private readonly db: Db) {}

  async modules(): Promise<CatalogModule[]> {
    const [mods, feats] = await Promise.all([
      this.db.select({ id: module.id, code: module.code, name: module.name }).from(module).orderBy(asc(module.code)),
      this.featureRows(),
    ]);
    return mods.map((m) => ({
      code: m.code,
      name: m.name,
      features: feats.filter((f) => f.moduleId === m.id).map(({ code, name, status, requires: r }) => ({ code, name, status, requires: r })),
    }));
  }

  async features(): Promise<FeatureRef[]> {
    return (await this.featureRows()).map(({ id, code, name, status, requires: r }) => ({ id, code, name, status, requires: r }));
  }

  async activePermissions(codes?: string[]): Promise<string[]> {
    if (codes && !codes.length) return [];
    const rows = await this.db.select({ code: permission.code }).from(permission)
      .where(and(codes && inArray(permission.code, codes), eq(permission.status, 'active'))).orderBy(asc(permission.code));
    return rows.map((r) => r.code);
  }

  systemRoles(tx?: TxHandle): Promise<SystemRoleDef[]> {
    return (tx ? dbOf(tx) : this.db).select({ name: systemRole.name, permissions: systemRole.permissions }).from(systemRole)
      .orderBy(asc(systemRole.moduleId), asc(systemRole.position));
  }

  navigationItems(): Promise<NavigationItemDef[]> {
    return this.db.select({
      module: module.code, moduleLabel: module.name, code: navigationItem.code, label: navigationItem.label,
      route: navigationItem.route, permission: navigationItem.permission, feature: feature.code,
    }).from(navigationItem)
      .innerJoin(module, eq(module.id, navigationItem.moduleId))
      .innerJoin(feature, eq(feature.id, navigationItem.featureId))
      .orderBy(asc(module.code), asc(navigationItem.position));
  }

  /** Features ordered by code, each with its prerequisites' codes ordered by code. */
  private async featureRows() {
    const [feats, edges] = await Promise.all([
      this.db.select({ id: feature.id, moduleId: feature.moduleId, code: feature.code, name: feature.name, status: feature.status })
        .from(feature).orderBy(asc(feature.code)),
      this.db.select({ featureId: featurePrerequisite.featureId, code: requires.code }).from(featurePrerequisite)
        .innerJoin(requires, eq(requires.id, featurePrerequisite.requiresFeatureId)).orderBy(asc(requires.code)),
    ]);
    return feats.map((f) => ({ ...f, requires: edges.filter((e) => e.featureId === f.id).map((e) => e.code) }));
  }

  async lock(): Promise<void> {
    await this.db.execute(sql`select pg_advisory_xact_lock(hashtext('erp:catalog-sync'))`);
  }

  async upsertModule(code: string, name: string): Promise<string> {
    const [row] = await this.db.insert(module).values({ code, name })
      .onConflictDoUpdate({ target: module.code, set: { name } }).returning({ id: module.id });
    return row.id;
  }

  async statuses(kind: CatalogKind, moduleId: string): Promise<Map<string, FeatureStatus>> {
    const t = table[kind];
    const rows = await this.db.select({ code: t.code, status: t.status }).from(t).where(eq(t.moduleId, moduleId));
    return new Map(rows.map((r) => [r.code, r.status]));
  }

  async upsertFeatures(moduleId: string, features: { code: string; name: string }[]): Promise<void> {
    if (!features.length) return;
    await this.db.insert(feature).values(features.map((f) => ({ moduleId, code: f.code, name: f.name })))
      .onConflictDoUpdate({ target: feature.code, set: { name: sql`excluded.name`, status: 'active' } });
  }

  async upsertPermissions(moduleId: string, codes: string[]): Promise<void> {
    if (!codes.length) return;
    await this.db.insert(permission).values(codes.map((code) => ({ moduleId, code })))
      .onConflictDoUpdate({ target: permission.code, set: { status: 'active' } });
  }

  async deprecateMissing(kind: CatalogKind, moduleId: string, keep: string[]): Promise<string[]> {
    const t = table[kind];
    const rows = await this.db.update(t).set({ status: 'deprecated' })
      .where(and(eq(t.moduleId, moduleId), eq(t.status, 'active'), keep.length ? notInArray(t.code, keep) : undefined))
      .returning({ code: t.code });
    return rows.map((r) => r.code);
  }

  async replaceNavigation(moduleId: string, items: ModuleManifest['navigation']): Promise<void> {
    await this.db.delete(navigationItem).where(eq(navigationItem.moduleId, moduleId));
    if (!items.length) return;
    // The manifest schema guarantees every item names one of its own (just upserted) features.
    const ids = await this.featureIds(items.map((n) => n.feature));
    await this.db.insert(navigationItem).values(items.map((n, i) => ({
      moduleId, code: n.code, label: n.label, route: n.route, featureId: ids.get(n.feature)!, permission: n.permission, position: i + 1,
    })));
  }

  async rolesTakenElsewhere(moduleId: string, names: string[]): Promise<{ name: string; module: string }[]> {
    if (!names.length) return [];
    return this.db.select({ name: systemRole.name, module: module.code }).from(systemRole)
      .innerJoin(module, eq(module.id, systemRole.moduleId))
      .where(and(ne(systemRole.moduleId, moduleId), inArray(systemRole.name, names)));
  }

  async replaceSystemRoles(moduleId: string, roles: SystemRoleDef[]): Promise<void> {
    await this.db.delete(systemRole).where(eq(systemRole.moduleId, moduleId));
    if (!roles.length) return;
    await this.db.insert(systemRole).values(roles.map((r, position) => ({ name: r.name, moduleId, permissions: r.permissions, position })));
  }

  async prerequisiteState(moduleId: string): Promise<{ status: Record<string, FeatureStatus>; others: PrerequisiteGraph }> {
    const [feats, edges] = await Promise.all([
      this.db.select({ code: feature.code, status: feature.status }).from(feature),
      this.db.select({ code: feature.code, requires: requires.code }).from(featurePrerequisite)
        .innerJoin(feature, eq(feature.id, featurePrerequisite.featureId))
        .innerJoin(requires, eq(requires.id, featurePrerequisite.requiresFeatureId))
        .where(ne(feature.moduleId, moduleId)),
    ]);
    const others: PrerequisiteGraph = {};
    for (const e of edges) (others[e.code] ??= []).push(e.requires);
    return { status: Object.fromEntries(feats.map((f) => [f.code, f.status])), others };
  }

  async replacePrerequisites(moduleId: string, graph: PrerequisiteGraph): Promise<void> {
    await this.db.delete(featurePrerequisite).where(inArray(featurePrerequisite.featureId,
      this.db.select({ id: feature.id }).from(feature).where(eq(feature.moduleId, moduleId))));
    const edges = Object.entries(graph).flatMap(([code, rs]) => rs.map((r) => [code, r] as const));
    if (!edges.length) return;
    // checkPrerequisites has already proven every code exists.
    const ids = await this.featureIds(edges.flat());
    await this.db.insert(featurePrerequisite).values(edges.map(([code, r]) => ({ featureId: ids.get(code)!, requiresFeatureId: ids.get(r)! })));
  }

  private async featureIds(codes: string[]): Promise<Map<string, string>> {
    const rows = await this.db.select({ id: feature.id, code: feature.code }).from(feature).where(inArray(feature.code, codes));
    return new Map(rows.map((r) => [r.code, r.id]));
  }
}

/** Runtime reads: the global erp_app pool. */
export const catalogRepositoryProvider: Provider = {
  provide: CATALOG_REPOSITORY, useFactory: (pool: Pool) => new DrizzleCatalogRepository(dbOfPool(pool)), inject: [Pool],
};

/** The deploy step and the tests sync on their own client, inside their own transaction. */
export const syncManifestOn = (client: Client | PoolClient, input: unknown) =>
  syncManifest(new DrizzleCatalogRepository(drizzle(client as PoolClient)), input);
