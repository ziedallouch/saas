import { Global, Module } from '@nestjs/common';
import { CATALOG_API } from '@erp/contracts';
import { catalogApi } from './application/catalog-api';
import { CATALOG_REPOSITORY, type CatalogRepository } from './application/catalog.repository';
import { LIST_MODULES, listModules } from './application/list-modules';
import { catalogRepositoryProvider } from './infrastructure/catalog.repository.drizzle';
import { CatalogController } from './presentation/catalog.controller';

// Read-only at runtime: modules and features are registered by the manifest migration step
// (scripts/sync-manifests.ts, as erp_migrator), never by hand in the portal. The Pool is the
// global erp_app pool from AppModule. Global so that CATALOG_API reaches modules that may not
// import this folder (no-cross-module).
@Global()
@Module({
  controllers: [CatalogController],
  providers: [
    catalogRepositoryProvider,
    { provide: LIST_MODULES, useFactory: listModules, inject: [CATALOG_REPOSITORY] },
    { provide: CATALOG_API, useFactory: (repo: CatalogRepository) => catalogApi(repo), inject: [CATALOG_REPOSITORY] },
  ],
  exports: [CATALOG_API],
})
export class CatalogModule {}
