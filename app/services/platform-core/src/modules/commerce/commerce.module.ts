import { Global, Module } from '@nestjs/common';
import { CATALOG_API, COMMERCE_API, TENANCY_API } from '@erp/contracts';
import { CACHE_BUSTER } from '../../shared/cache-buster';
import { TENANT_TX } from '../../shared/tenant-tx';
import { commerceApi } from './application/commerce-api';
import { ENTITLEMENT, entitlement } from './application/entitlement';
import { PACK_SUBSCRIBER_REPOSITORY, PACK_SUBSCRIBERS, packSubscribers } from './application/pack-subscribers';
import { PACK_REPOSITORY } from './application/pack.repository';
import { PACKS, packs } from './application/packs';
import { SUBSCRIPTION_REPOSITORY } from './application/subscription.repository';
import { SUBSCRIPTIONS, subscriptions } from './application/subscriptions';
import { UNASSIGNED_FEATURES, unassignedFeatures } from './application/unassigned-features';
import { packSubscriberRepositoryProvider } from './infrastructure/pack-subscriber.repository.drizzle';
import { packRepositoryProvider } from './infrastructure/pack.repository.drizzle';
import { DrizzleSubscriptionRepository } from './infrastructure/subscription.repository.drizzle';
import { PackController } from './presentation/pack.controller';
import { SubscriptionController } from './presentation/subscription.controller';
import { UnassignedController } from './presentation/unassigned.controller';

// What is sold and who bought it: packs and their versions (global, erp_app pool), subscriptions
// and the entitlement they grant (tenant data, TenantTx). Global so that COMMERCE_API reaches
// provisioning, which may not import this folder; TENANCY_API comes from the tenancy module.
@Global()
@Module({
  controllers: [PackController, SubscriptionController, UnassignedController],
  providers: [
    packRepositoryProvider,
    packSubscriberRepositoryProvider,
    { provide: SUBSCRIPTION_REPOSITORY, useValue: new DrizzleSubscriptionRepository() },
    { provide: PACKS, useFactory: packs, inject: [PACK_REPOSITORY, CATALOG_API] },
    { provide: SUBSCRIPTIONS, useFactory: subscriptions, inject: [TENANT_TX, SUBSCRIPTION_REPOSITORY, TENANCY_API, CACHE_BUSTER] },
    { provide: PACK_SUBSCRIBERS, useFactory: packSubscribers, inject: [PACK_SUBSCRIBER_REPOSITORY, SUBSCRIPTIONS] },
    { provide: ENTITLEMENT, useFactory: entitlement, inject: [TENANT_TX, SUBSCRIPTION_REPOSITORY, TENANCY_API, CATALOG_API] },
    { provide: UNASSIGNED_FEATURES, useFactory: unassignedFeatures, inject: [PACK_REPOSITORY, CATALOG_API] },
    { provide: COMMERCE_API, useFactory: commerceApi, inject: [SUBSCRIPTIONS] },
  ],
  exports: [COMMERCE_API],
})
export class CommerceModule {}
