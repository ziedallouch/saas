import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { currentContext } from '@erp/nest-platform';
import { z } from 'zod';
import { adminFor } from '../../../shared/presentation/admin-for';
import { parse } from '../../../shared/errors';
import { ENTITLEMENT, type ResolveEntitlement } from '../application/entitlement';
import { SUBSCRIPTIONS, type Subscriptions } from '../application/subscriptions';

const Target = z.object({ packVersionId: z.string().uuid() }).strict();

@Controller()
export class SubscriptionController {
  constructor(
    @Inject(SUBSCRIPTIONS) private readonly subs: Subscriptions,
    @Inject(ENTITLEMENT) private readonly resolveEntitlement: ResolveEntitlement,
  ) {}

  @Get('subscription')
  own() {
    return this.subs.get(currentContext());
  }

  /** The gateway's fallback on a Redis miss (Server_Architecture §4.1 step 6). */
  @Get('entitlement')
  entitlement() {
    return this.resolveEntitlement(currentContext());
  }

  @Get('admin/tenants/:id/subscription')
  one(@Param('id') id: string) {
    return this.subs.get(adminFor(id));
  }

  @Post('admin/tenants/:id/subscription')
  @HttpCode(201)
  subscribe(@Param('id') id: string, @Body() body: unknown) {
    return this.subs.subscribe(adminFor(id), parse(Target, body).packVersionId);
  }

  @Put('admin/tenants/:id/subscription')
  change(@Param('id') id: string, @Body() body: unknown) {
    return this.subs.change(adminFor(id), parse(Target, body).packVersionId);
  }
}
