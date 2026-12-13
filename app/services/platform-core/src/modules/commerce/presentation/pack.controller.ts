import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { Feature } from '@erp/contracts';
import { currentContext } from '@erp/nest-platform';
import { z } from 'zod';
import { parse } from '../../../shared/errors';
import { PACK_SUBSCRIBERS, type PackSubscribers } from '../application/pack-subscribers';
import { PACKS, type Packs } from '../application/packs';

const Id = z.string().uuid();
const CreatePack = z.object({
  code: z.string().regex(/^[a-z][a-z0-9_]*$/),
  name: z.string().trim().min(1).max(200),
  billingCycle: z.enum(['monthly', 'yearly']),
}).strict();
const SetFeatures = z.object({ features: z.array(Feature).max(500) }).strict();
// numeric(12,2): a decimal string, never a JSON number, so no float rounding on the way in.
const SetPrice = z.object({ price: z.string().regex(/^\d{1,10}(\.\d{1,2})?$/), currency: z.string().regex(/^[A-Z]{3}$/) }).strict();

@Controller('admin')
export class PackController {
  constructor(
    @Inject(PACKS) private readonly packs: Packs,
    @Inject(PACK_SUBSCRIBERS) private readonly subscribers: PackSubscribers,
  ) {}

  @Get('packs')
  list() {
    return this.packs.list(currentContext());
  }

  @Post('packs')
  @HttpCode(201)
  create(@Body() body: unknown) {
    return this.packs.create(currentContext(), parse(CreatePack, body));
  }

  @Post('packs/:id/versions')
  @HttpCode(201)
  newDraft(@Param('id') id: string) {
    return this.packs.newDraft(currentContext(), parse(Id, id));
  }

  @Put('pack-versions/:id/features')
  setFeatures(@Param('id') id: string, @Body() body: unknown) {
    return this.packs.setFeatures(currentContext(), parse(Id, id), parse(SetFeatures, body).features);
  }

  @Put('pack-versions/:id/price')
  setPrice(@Param('id') id: string, @Body() body: unknown) {
    const { price, currency } = parse(SetPrice, body);
    return this.packs.setPrice(currentContext(), parse(Id, id), price, currency);
  }

  @Post('pack-versions/:id/publish')
  @HttpCode(200)
  publish(@Param('id') id: string) {
    return this.packs.publish(currentContext(), parse(Id, id));
  }

  /** Tenants per version of the pack (no tenant data: read from the global pack_subscriber mirror). */
  @Get('packs/:id/subscribers')
  subscriberCounts(@Param('id') id: string) {
    return this.subscribers.counts(currentContext(), parse(Id, id));
  }

  /** Moves every active tenant on another version of the pack to this one, each as its own prorated change. */
  @Post('pack-versions/:id/move-subscribers')
  @HttpCode(200)
  moveSubscribers(@Param('id') id: string) {
    return this.subscribers.moveAll(currentContext(), parse(Id, id));
  }
}
