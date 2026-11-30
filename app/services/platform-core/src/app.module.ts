import { Inject, MiddlewareConsumer, Module, NestModule, OnApplicationShutdown } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ACCESS_AUDIT, erpContextMiddleware, TenantConnectionProvider } from '@erp/nest-platform';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { CatalogController } from './catalog/catalog.controller';
import { CatalogService } from './catalog/catalog.service';
import { NavigationController, NavigationService } from './catalog/navigation';
import { createRedis, EntitlementCache } from './shared/entitlement-cache';
import { TenantContextErrorFilter } from './shared/errors';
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

@Module({
  controllers: [TenantController, CatalogController, PackController, SubscriptionController, PermissionController, RoleController, NavigationController, ExportController],
  providers: [
    // ERP_DATABASE_URL must connect as erp_app — never as erp_migrator, the table owner.
    { provide: Pool, useFactory: () => new Pool({ connectionString: env('ERP_DATABASE_URL') }) },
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
    CatalogService,
    NavigationService,
    PackService,
    SubscriptionService,
    PermissionService,
    RoleService,
    { provide: APP_FILTER, useClass: TenantContextErrorFilter },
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
