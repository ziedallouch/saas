import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { currentContext } from '@erp/nest-platform';
import { z } from 'zod';
import { parse } from '../../../shared/errors';
import { ENGINE, type Engine } from '../application/engine';

const Decision = z.object({
  revision: z.number().int().min(0), state: z.string().min(1).max(64), comment: z.string().max(2000).nullable(),
}).strict();

// No feature guard: the engine serves every document type, and checks the type's feature and the
// caller's place on each request itself (not an approver and not involved → 404).
@Controller('workflow')
export class WorkflowController {
  constructor(@Inject(ENGINE) private readonly engine: Engine) {}

  @Get('inbox')
  inbox() {
    return this.engine.inbox(currentContext());
  }

  @Post('requests/:id/decide')
  @HttpCode(200)
  decide(@Param('id') id: string, @Body() body: unknown) {
    return this.engine.decide(currentContext(), parse(z.string().uuid(), id), parse(Decision, body));
  }
}
