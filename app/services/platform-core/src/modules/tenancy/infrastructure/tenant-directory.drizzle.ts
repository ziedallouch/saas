import { asc } from 'drizzle-orm';
import type { Db } from '../../../shared/infrastructure/db';
import type { DirectoryEntry, TenantDirectoryRepository } from '../application/tenant-directory';
import { tenantDirectory } from './schema';

export class DrizzleTenantDirectory implements TenantDirectoryRepository {
  constructor(private readonly db: Db) {}

  list(): Promise<DirectoryEntry[]> {
    return this.db.select().from(tenantDirectory).orderBy(asc(tenantDirectory.name), asc(tenantDirectory.createdAt));
  }
}
