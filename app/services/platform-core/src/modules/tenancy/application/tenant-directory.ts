import { type ErpContext, PlatformRole, type TenantStatus } from '@erp/contracts';
import { requirePlatformRole } from '../../../shared/platform-role';

export interface DirectoryEntry { id: string; name: string; status: TenantStatus; createdAt: Date; isolationMode: 'shared' | 'dedicated'; dbServer: string | null; dbName: string | null }

/** Reads platform.tenant_directory (global, no RLS): the only cross-tenant read. */
export interface TenantDirectoryRepository { list(): Promise<DirectoryEntry[]> }
export const TENANT_DIRECTORY_REPOSITORY = Symbol('TENANT_DIRECTORY_REPOSITORY');

export interface TenantDirectory {
  /** Every tenant ordered by name; any staff role. Opening one still goes through acting-on (and its log). */
  list(ctx: ErpContext): Promise<DirectoryEntry[]>;
}
export const TENANT_DIRECTORY = Symbol('TENANT_DIRECTORY');

export const tenantDirectory = (repo: TenantDirectoryRepository): TenantDirectory => ({
  async list(ctx) {
    requirePlatformRole(ctx, PlatformRole.options);
    return repo.list();
  },
});
