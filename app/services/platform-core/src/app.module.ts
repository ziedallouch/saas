import { Global, Inject, MiddlewareConsumer, Module, NestModule, OnApplicationShutdown } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { erpContextMiddleware, TenantConnectionProvider } from '@erp/nest-platform';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { UnassignedController, UnassignedService } from './catalog/unassigned';
import { AccessModule } from './modules/access/access.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { CACHE_BUSTER } from './shared/cache-buster';
import { createRedis, EntitlementCache } from './shared/entitlement-cache';
import { AppErrorFilter, TenantContextErrorFilter } from './shared/infrastructure/error-filters';
import { TenantTxAdapter } from './shared/infrastructure/tenant-tx.adapter';
import { TENANT_TX } from './shared/tenant-tx';
import { ExportController } from './export/export.controller';
import { PackController } from './pack/pack.controller';
import { PackService } from './pack/pack.service';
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

// The erp_app pool and the tenant transaction built on it, visible to every module (global
// catalog and pack tables read from the pool; tenant data goes through TENANT_TX).
@Global()
@Module({
  providers: [
    // ERP_DATABASE_URL must connect as erp_app — never as erp_migrator, the table owner.
    { provide: Pool, useFactory: () => new Pool({ connectionString: env('ERP_DATABASE_URL') }) },
    { provide: TenantConnectionProvider, useFactory: (p: Pool) => new TenantConnectionProvider(p), inject: [Pool] },
    { provide: TENANT_TX, useClass: TenantTxAdapter },
  ],
  exports: [Pool, TenantConnectionProvider, TENANT_TX],
})
class DatabaseModule {}

// The gateway's entitlement cache, visible to every module; platform-core only ever deletes from it.
@Global()
@Module({
  providers: [
    { provide: Redis, useFactory: () => createRedis(env('ERP_REDIS_URL')) },
    EntitlementCache,
    { provide: CACHE_BUSTER, useExisting: EntitlementCache },
  ],
  exports: [Redis, EntitlementCache, CACHE_BUSTER],
})
class CacheModule {}

@Module({
  imports: [DatabaseModule, CacheModule, CatalogModule, AccessModule],
  controllers: [TenantController, UnassignedController, PackController, SubscriptionController, ExportController],
  providers: [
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
    PackService,
    SubscriptionService,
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
