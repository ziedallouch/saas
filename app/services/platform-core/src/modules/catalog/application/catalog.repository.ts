import type { CatalogModule, FeatureRef, ModuleManifest, NavigationItemDef, SystemRoleDef, TxHandle } from '@erp/contracts';
import type { FeatureStatus, PrerequisiteGraph } from '../domain/manifest';

export type CatalogKind = 'feature' | 'permission';

/** The catalog tables. Reads run on the erp_app pool; sync runs on the deploy step's transaction. */
export interface CatalogRepository {
  modules(): Promise<CatalogModule[]>;
  features(): Promise<FeatureRef[]>;
  activePermissions(codes?: string[]): Promise<string[]>;
  /** On the given transaction's connection when there is one (system_role is global, no RLS), else on the pool. */
  systemRoles(tx?: TxHandle): Promise<SystemRoleDef[]>;
  navigationItems(): Promise<NavigationItemDef[]>;

  /** Serialises concurrent syncs until the transaction ends. */
  lock(): Promise<void>;
  upsertModule(code: string, name: string): Promise<string>;
  statuses(kind: CatalogKind, moduleId: string): Promise<Map<string, FeatureStatus>>;
  /** Registers new codes, renames and reactivates existing ones. */
  upsertFeatures(moduleId: string, features: { code: string; name: string }[]): Promise<void>;
  upsertPermissions(moduleId: string, codes: string[]): Promise<void>;
  /** Deprecates this module's active codes not in `keep`; returns them. */
  deprecateMissing(kind: CatalogKind, moduleId: string, keep: string[]): Promise<string[]>;
  replaceNavigation(moduleId: string, items: ModuleManifest['navigation']): Promise<void>;
  rolesTakenElsewhere(moduleId: string, names: string[]): Promise<{ name: string; module: string }[]>;
  replaceSystemRoles(moduleId: string, roles: SystemRoleDef[]): Promise<void>;
  /** Every feature's status, and the stored prerequisite edges of every other module. */
  prerequisiteState(moduleId: string): Promise<{ status: Record<string, FeatureStatus>; others: PrerequisiteGraph }>;
  replacePrerequisites(moduleId: string, graph: PrerequisiteGraph): Promise<void>;
}
export const CATALOG_REPOSITORY = Symbol('CATALOG_REPOSITORY');
