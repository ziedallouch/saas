import type { CatalogModule } from '@erp/contracts';
import type { CatalogRepository } from './catalog.repository';

/** Any verified caller: the tenant portal needs the full list to grey out what it lacks. */
export type ListModules = () => Promise<CatalogModule[]>;
export const LIST_MODULES = Symbol('LIST_MODULES');
export const listModules = (repo: CatalogRepository): ListModules => () => repo.modules();
