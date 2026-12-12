import { Global, Inject, MiddlewareConsumer, Module, NestModule, OnApplicationShutdown } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { databaseUrl, erpContextMiddleware, TenantConnectionProvider, type TenantLocation } from '@erp/nest-platform';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { AccessModule } from './modules/access/access.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { CommerceModule } from './modules/commerce/commerce.module';
import { HrModule } from './modules/hr/hr.module';
import { TenancyModule } from './modules/tenancy/tenancy.module';
import { WorkflowModule } from './modules/workflow/workflow.module';
import { CACHE_BUSTER } from './shared/cache-buster';
import { createRedis, EntitlementCache } from './shared/infrastructure/entitlement-cache';
import { AppErrorFilter, TenantContextErrorFilter } from './shared/infrastructure/error-filters';
import { TenantTxAdapter } from './shared/infrastructure/tenant-tx.adapter';
import { TENANT_TX } from './shared/tenant-tx';

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

// One erp_app pool per dedicated tenant database, opened on first use and ended at shutdown.
class DedicatedPools {
  private readonly pools = new Map<string, Pool>();

  poolFor = (loc: TenantLocation): Pool => {
    // 'main' is the only server: its base URL is ERP_DATABASE_URL. Fail closed on any other.
    if (loc.server !== 'main' || !loc.dbName) throw new Error(`unknown database location ${loc.server}/${loc.dbName}`);
    let pool = this.pools.get(loc.dbName);
    if (!pool) {
      pool = new Pool({ connectionString: databaseUrl(env('ERP_DATABASE_URL'), loc.dbName), max: 5, idleTimeoutMillis: 60_000 });
      this.pools.set(loc.dbName, pool);
    }
    return pool;
  };

  end() {
    return Promise.all([...this.pools.values()].map((p) => p.end()));
  }
}

// The erp_app pool and the tenant transaction built on it, visible to every module (global
// catalog and pack tables read from the pool; tenant data goes through TENANT_TX).
@Global()
@Module({
  providers: [
    // ERP_DATABASE_URL must connect as erp_app — never as erp_migrator, the table owner.
    { provide: Pool, useFactory: () => new Pool({ connectionString: env('ERP_DATABASE_URL') }) },
    DedicatedPools,
    { provide: TenantConnectionProvider, useFactory: (p: Pool, d: DedicatedPools) => new TenantConnectionProvider(p, d.poolFor), inject: [Pool, DedicatedPools] },
    { provide: TENANT_TX, useClass: TenantTxAdapter },
  ],
  exports: [Pool, DedicatedPools, TenantConnectionProvider, TENANT_TX],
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
  imports: [DatabaseModule, CacheModule, CatalogModule, AccessModule, CommerceModule, TenancyModule, WorkflowModule, HrModule],
  providers: [
    { provide: APP_FILTER, useClass: TenantContextErrorFilter },
    { provide: APP_FILTER, useClass: AppErrorFilter },
  ],
})
export class AppModule implements NestModule, OnApplicationShutdown {
  constructor(
    @Inject(Pool) private readonly pool: Pool,
    @Inject(DedicatedPools) private readonly dedicated: DedicatedPools,
    @Inject(Redis) private readonly redis: Redis,
  ) {}

  onApplicationShutdown() {
    this.redis.disconnect();
    return Promise.all([this.pool.end(), this.dedicated.end()]);
  }

  configure(consumer: MiddlewareConsumer) {
    // Comma-separated, current first: the previous secret stays valid during a rotation.
    consumer.apply(erpContextMiddleware(env('ERP_CTX_SECRETS').split(','))).forRoutes('*');
  }
}
