import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { currentContext } from '@erp/nest-platform';
import { z } from 'zod';
import { parse } from '../shared/errors';
import { adminFor } from '../tenant/tenant.controller';
import { SubscriptionService } from './subscription.service';

const Target = z.object({ packVersionId: z.string().uuid() }).strict();

@Controller()
export class SubscriptionController {
  constructor(@Inject(SubscriptionService) private readonly subs: SubscriptionService) {}

  @Get('subscription')
  own() {
    return this.subs.get(currentContext());
  }

  /** The gateway's fallback on a Redis miss (Server_Architecture §4.1 step 6). */
  @Get('entitlement')
  entitlement() {
    return this.subs.entitlement(currentContext());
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
