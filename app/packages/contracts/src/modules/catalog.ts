import type { TxHandle } from './tx';

export interface FeatureRef { id: string; code: string; name: string; status: 'active' | 'deprecated'; requires: string[] }
export interface CatalogModule { code: string; name: string; features: Omit<FeatureRef, 'id'>[] }
export interface NavigationItemDef { module: string; moduleLabel: string; code: string; label: string; route: string; permission: string; feature: string }
export interface SystemRoleDef { name: string; permissions: string[] }   // ordered by module, position
export interface CatalogApi {
  modules(): Promise<CatalogModule[]>;
  features(): Promise<FeatureRef[]>;                    // all, ordered by code
  /** Of `codes`, those active; every active permission when `codes` is omitted. Ordered by code. */
  activePermissions(codes?: string[]): Promise<string[]>;
  /** On tx when given: a caller holding a tenant transaction must not check out a second pool connection. */
  systemRoles(tx?: TxHandle): Promise<SystemRoleDef[]>;
  navigationItems(): Promise<NavigationItemDef[]>;      // ordered by module code, position
}
export const CATALOG_API = Symbol('CATALOG_API');
