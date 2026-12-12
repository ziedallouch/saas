import { Global, Logger, Module } from '@nestjs/common';
import { ACCESS_API, type AccessApi, COMMERCE_API, TENANCY_API } from '@erp/contracts';
import { dbNameFor } from '@erp/nest-platform';
import { CACHE_BUSTER, type CacheBuster } from '../../shared/cache-buster';
import { TENANT_TX, type TenantTx } from '../../shared/tenant-tx';
import { CREATE_TENANT, createTenant } from './application/create-tenant';
import { IDENTITY_PROVIDER, type IdentityProvider } from './application/identity-provider';
import { PROVISIONING, provisioning } from './application/provisioning';
import { tenancyApi } from './application/tenancy-api';
import { TENANT_USERS, tenantUsers } from './application/tenant-users';
import { TENANT_REPOSITORY, type TenantRepository } from './application/tenant.repository';
import { STAFF, staff } from './application/staff';
import { TENANT_DIRECTORY, TENANT_DIRECTORY_REPOSITORY, tenantDirectory } from './application/tenant-directory';
import { TENANTS, type Tenants, tenants } from './application/tenants';
import { KeycloakAdmin } from './infrastructure/keycloak-admin';
import { tenantDirectoryRepositoryProvider } from './infrastructure/tenant-directory.drizzle';
import { DrizzleTenantRepository } from './infrastructure/tenant.repository.drizzle';
import { ExportController } from './presentation/export.controller';
import { StaffController } from './presentation/staff.controller';
import { TenantController } from './presentation/tenant.controller';
import { UserController } from './presentation/user.controller';

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

// The tenant itself: its lifecycle, creation with default roles, provisioning (Keycloak), its
// users and the per-tenant export. Global so that TENANCY_API reaches commerce, which may not import this folder.
@Global()
@Module({
  controllers: [TenantController, ExportController, UserController, StaffController],
  providers: [
    { provide: TENANT_REPOSITORY, useValue: new DrizzleTenantRepository() },
    // Optional: only provisioning and user changes talk to Keycloak. ERP_KEYCLOAK_SECRET is the confidential
    // client's secret (dev: KC_PLATFORM_CORE_SECRET in dev/.env).
    {
      provide: IDENTITY_PROVIDER,
      useFactory: () => process.env.ERP_KEYCLOAK_URL
        ? new KeycloakAdmin(process.env.ERP_KEYCLOAK_URL, process.env.ERP_KEYCLOAK_REALM ?? 'erp',
            process.env.ERP_KEYCLOAK_CLIENT_ID ?? 'erp-platform-core', env('ERP_KEYCLOAK_SECRET'))
        : null,
    },
    { provide: TENANTS, useFactory: tenants, inject: [TENANT_TX, TENANT_REPOSITORY, CACHE_BUSTER] },
    {
      provide: CREATE_TENANT, inject: [TENANT_TX, TENANT_REPOSITORY, ACCESS_API, TENANTS],
      useFactory: (tx: TenantTx, repo: TenantRepository, access: AccessApi, t: Tenants) => createTenant(tx, repo, access, t, dbNameFor),
    },
    { provide: PROVISIONING, useFactory: provisioning, inject: [CREATE_TENANT, TENANTS, COMMERCE_API, IDENTITY_PROVIDER, TENANT_TX, TENANT_REPOSITORY] },
    {
      provide: TENANT_USERS,
      useFactory: (tx: TenantTx, repo: TenantRepository, idp: IdentityProvider | null, access: AccessApi, cache: CacheBuster) =>
        tenantUsers(tx, repo, idp, access, cache, new Logger('TenantUsers')),
      inject: [TENANT_TX, TENANT_REPOSITORY, IDENTITY_PROVIDER, ACCESS_API, CACHE_BUSTER],
    },
    tenantDirectoryRepositoryProvider,
    { provide: TENANT_DIRECTORY, useFactory: tenantDirectory, inject: [TENANT_DIRECTORY_REPOSITORY] },
    { provide: STAFF, useFactory: staff, inject: [IDENTITY_PROVIDER] },
    { provide: TENANCY_API, useFactory: tenancyApi, inject: [TENANT_REPOSITORY] },
  ],
  exports: [TENANCY_API],
})
export class TenancyModule {}
