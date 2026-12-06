import type { Provider } from '@nestjs/common';
import { asc } from 'drizzle-orm';
import { Pool } from 'pg';
import { type Db, dbOfPool } from '../../../shared/infrastructure/db';
import { type DirectoryEntry, TENANT_DIRECTORY_REPOSITORY, type TenantDirectoryRepository } from '../application/tenant-directory';
import { tenantDirectory } from './schema';

export class DrizzleTenantDirectory implements TenantDirectoryRepository {
  constructor(private readonly db: Db) {}

  list(): Promise<DirectoryEntry[]> {
    return this.db.select().from(tenantDirectory).orderBy(asc(tenantDirectory.name), asc(tenantDirectory.createdAt));
  }
}

/** Global table, no RLS: read on the shared erp_app pool, outside a tenant transaction. */
export const tenantDirectoryRepositoryProvider: Provider = {
  provide: TENANT_DIRECTORY_REPOSITORY, useFactory: (pool: Pool) => new DrizzleTenantDirectory(dbOfPool(pool)), inject: [Pool],
};
