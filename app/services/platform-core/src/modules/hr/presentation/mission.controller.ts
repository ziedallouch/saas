import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { currentContext, RequireFeature, RequirePermission } from '@erp/nest-platform';
import { z } from 'zod';
import { parse } from '../../../shared/errors';
import { MISSIONS, type Missions } from '../application/mission';
import { Day, Id } from './hr.controller';

const Text = z.string().trim().min(1).max(500);
const Fields = z.object({ destination: Text, purpose: Text, startDate: Day, endDate: Day });
const NewMission = Fields.extend({ employeeId: Id.optional() }).strict();

// Feature hr.mission on every route. Deciding is the workflow engine's (POST /workflow/requests/:id/decide).
// Listing also works through the direct-report and approver relationships, so it declares no permission and the application filters.
@Controller('hr/missions')
@RequireFeature('hr.mission')
export class MissionController {
  constructor(@Inject(MISSIONS) private readonly missions: Missions) {}

  @Get()
  list() {
    return this.missions.list(currentContext());
  }

  @Post()
  @HttpCode(201)
  @RequirePermission('hr.mission.write')
  create(@Body() body: unknown) {
    return this.missions.create(currentContext(), parse(NewMission, body));
  }

  /** The workflow decides who may: the requester or whoever filed it, while it is returned to them. */
  @Post(':id/resubmit')
  @HttpCode(200)
  @RequirePermission('hr.mission.write')
  resubmit(@Param('id') id: string, @Body() body: unknown) {
    return this.missions.resubmit(currentContext(), parse(Id, id), parse(Fields.strict(), body));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('hr.mission.write')
  cancel(@Param('id') id: string) {
    return this.missions.cancel(currentContext(), parse(Id, id));
  }
}
