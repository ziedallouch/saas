import { Global, Inject, MiddlewareConsumer, Module, NestModule, OnApplicationShutdown } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ACCESS_AUDIT, erpContextMiddleware, TenantConnectionProvider } from '@erp/nest-platform';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { NavigationController, NavigationService } from './catalog/navigation';
import { UnassignedController, UnassignedService } from './catalog/unassigned';
import { CatalogModule } from './modules/catalog/catalog.module';
import { createRedis, EntitlementCache } from './shared/entitlement-cache';
import { AppErrorFilter, TenantContextErrorFilter } from './shared/infrastructure/error-filters';
import { ExportController } from './export/export.controller';
import { securityAudit } from './security-audit';
import { PackController } from './pack/pack.controller';
import { PermissionController } from './permission/permission.controller';
import { PermissionService } from './permission/permission.service';
import { PackService } from './pack/pack.service';
import { RoleController } from './role/role.controller';
import { RoleService } from './role/role.service';
import { SubscriptionController } from './subscription/subscription.controller';
import { SubscriptionService } from './subscription/subscription.service';
import { TenantController } from './tenant/tenant.controller';
import { KeycloakAdmin } from './tenant/keycloak-admin';
import { ProvisioningService } from './tenant/provisioning.service';
import { TenantService } from './tenant/tenant.service';

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

// The erp_app pool, visible to every module (global catalog and pack tables read from it).
@Global()
@Module({
  // ERP_DATABASE_URL must connect as erp_app — never as erp_migrator, the table owner.
  providers: [{ provide: Pool, useFactory: () => new Pool({ connectionString: env('ERP_DATABASE_URL') }) }],
  exports: [Pool],
})
class DatabaseModule {}

@Module({
  imports: [DatabaseModule, CatalogModule],
  controllers: [TenantController, UnassignedController, PackController, SubscriptionController, PermissionController, RoleController, NavigationController, ExportController],
  providers: [
    { provide: TenantConnectionProvider, useFactory: (p: Pool) => new TenantConnectionProvider(p), inject: [Pool] },
    // Where @RequirePermission records denials (Documentation §10).
    { provide: ACCESS_AUDIT, useFactory: securityAudit, inject: [TenantConnectionProvider] },
    // The gateway's entitlement cache; platform-core only ever deletes from it.
    { provide: Redis, useFactory: () => createRedis(env('ERP_REDIS_URL')) },
    EntitlementCache,
    // Optional: only tenant provisioning talks to Keycloak. ERP_KEYCLOAK_SECRET is the
    // confidential client's secret (dev: KC_PLATFORM_CORE_SECRET in dev/.env).
    {
      provide: KeycloakAdmin,
      useFactory: () => process.env.ERP_KEYCLOAK_URL
        ? new KeycloakAdmin(process.env.ERP_KEYCLOAK_URL, process.env.ERP_KEYCLOAK_REALM ?? 'erp',
            process.env.ERP_KEYCLOAK_CLIENT_ID ?? 'erp-platform-core', env('ERP_KEYCLOAK_SECRET'))
        : null,
    },
    TenantService,
    ProvisioningService,
    UnassignedService,
    NavigationService,
    PackService,
    SubscriptionService,
    PermissionService,
    RoleService,
    { provide: APP_FILTER, useClass: TenantContextErrorFilter },
    { provide: APP_FILTER, useClass: AppErrorFilter },
  ],
})
export class AppModule implements NestModule, OnApplicationShutdown {
  constructor(@Inject(Pool) private readonly pool: Pool, @Inject(Redis) private readonly redis: Redis) {}

  onApplicationShutdown() {
    this.redis.disconnect();
    return this.pool.end();
  }

  configure(consumer: MiddlewareConsumer) {
    // Comma-separated, current first: the previous secret stays valid during a rotation.
    consumer.apply(erpContextMiddleware(env('ERP_CTX_SECRETS').split(','))).forRoutes('*');
  }
}
