import type { CatalogApi } from '@erp/contracts';
import type { CatalogRepository } from './catalog.repository';
import { listModules } from './list-modules';

/** What other modules may read from the catalog (in-process today, HTTP later). Read-only. */
export const catalogApi = (repo: CatalogRepository): CatalogApi => ({
  modules: listModules(repo),
  features: () => repo.features(),
  activePermissions: (codes) => repo.activePermissions(codes),
  systemRoles: (tx) => repo.systemRoles(tx),
  navigationItems: () => repo.navigationItems(),
});
