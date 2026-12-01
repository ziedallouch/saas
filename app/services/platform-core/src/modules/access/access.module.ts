import { Global, Module } from '@nestjs/common';
import { ACCESS_API, CATALOG_API, PEOPLE_DIRECTORY } from '@erp/contracts';
import { ACCESS_AUDIT } from '@erp/nest-platform';
import { CACHE_BUSTER } from '../../shared/cache-buster';
import { TENANT_TX } from '../../shared/tenant-tx';
import { CALLER_NAVIGATION, callerNavigation } from './application/navigation';
import { CALLER_PERMISSIONS, callerPermissions } from './application/caller-permissions';
import { accessApi } from './application/on-tenant-created';
import { recordDenial } from './application/record-denial';
import { ROLE_REPOSITORY } from './application/role.repository';
import { ROLES, roles } from './application/roles';
import { DrizzleRoleRepository } from './infrastructure/role.repository.drizzle';
import { UserRoleController } from './presentation/user-role.controller';
import { NavigationController } from './presentation/navigation.controller';
import { PermissionController } from './presentation/permission.controller';
import { USER_ROLES, userRoles } from './application/user-roles';
import { RoleController } from './presentation/role.controller';

// Who may do and see what: tenant roles, permission resolution, the menu, denial records.
// Global so that ACCESS_AUDIT reaches @RequirePermission's guard in every module, and
// ACCESS_API reaches tenancy, neither of which may import this folder.
@Global()
@Module({
  controllers: [RoleController, UserRoleController, PermissionController, NavigationController],
  providers: [
    { provide: ROLE_REPOSITORY, useValue: new DrizzleRoleRepository() },
    { provide: ROLES, useFactory: roles, inject: [TENANT_TX, ROLE_REPOSITORY, CATALOG_API, CACHE_BUSTER] },
    { provide: USER_ROLES, useFactory: userRoles, inject: [TENANT_TX, ROLE_REPOSITORY, CACHE_BUSTER] },
    { provide: CALLER_PERMISSIONS, useFactory: callerPermissions, inject: [TENANT_TX, ROLE_REPOSITORY, { token: PEOPLE_DIRECTORY, optional: true }] },
    { provide: CALLER_NAVIGATION, useFactory: callerNavigation, inject: [CATALOG_API] },
    // Where @RequirePermission records denials (Documentation §10).
    { provide: ACCESS_AUDIT, useFactory: recordDenial, inject: [TENANT_TX, ROLE_REPOSITORY] },
    { provide: ACCESS_API, useFactory: accessApi, inject: [CATALOG_API, ROLE_REPOSITORY] },
  ],
  exports: [ACCESS_API, ACCESS_AUDIT],
})
export class AccessModule {}
