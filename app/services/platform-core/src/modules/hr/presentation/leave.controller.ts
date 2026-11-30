import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { currentContext, RequireFeature, RequirePermission } from '@erp/nest-platform';
import { z } from 'zod';
import { parse } from '../../../shared/errors';
import { LEAVE, type Leave } from '../application/leave';
import { atLeastOne, Day, Id, Name } from './hr.controller';

const Days = z.number().positive().max(366).multipleOf(0.5);
const Text = z.string().trim().max(2000);
const TypeFields = z.object({ name: Name, paid: z.boolean(), annualDays: Days.nullable() });
const NewType = TypeFields.extend({ paid: z.boolean().default(true), annualDays: Days.nullable().default(null) }).strict();
const TypeChanges = TypeFields.partial().strict().refine(atLeastOne, 'nothing to change');
const NewRequest = z.object({
  employeeId: Id.optional(), leaveTypeId: Id, startDate: Day, endDate: Day, reason: Text.nullable().default(null),
}).strict();
const Decision = z.object({ note: Text.nullable().default(null) }).strict().default({});
const BalanceQuery = z.object({ employeeId: Id.optional(), year: z.coerce.number().int().min(2000).max(2100).optional() }).strict();

// Feature hr.leave on every route. Reading requests and balances, and deciding, also work through the
// direct-report relationship, so those routes declare no permission and the application filters
// (fail closed: no scope and no reports → nothing). The rest declares its permission here.
@Controller('hr/leave')
@RequireFeature('hr.leave')
export class LeaveController {
  constructor(@Inject(LEAVE) private readonly leave: Leave) {}

  @Get('types')
  @RequirePermission('hr.leave.read')
  types() {
    return this.leave.types(currentContext());
  }

  /** Tenant scope on hr.leave.approve, checked in the application. */
  @Post('types')
  @HttpCode(201)
  @RequirePermission('hr.leave.approve')
  createType(@Body() body: unknown) {
    return this.leave.createType(currentContext(), parse(NewType, body));
  }

  @Patch('types/:id')
  @RequirePermission('hr.leave.approve')
  updateType(@Param('id') id: string, @Body() body: unknown) {
    return this.leave.updateType(currentContext(), parse(Id, id), parse(TypeChanges, body));
  }

  @Get('requests')
  requests() {
    return this.leave.requests(currentContext());
  }

  @Post('requests')
  @HttpCode(201)
  @RequirePermission('hr.leave.write')
  request(@Body() body: unknown) {
    return this.leave.request(currentContext(), parse(NewRequest, body));
  }

  @Post('requests/:id/approve')
  @HttpCode(200)
  approve(@Param('id') id: string, @Body() body: unknown) {
    return this.leave.decide(currentContext(), parse(Id, id), 'approved', parse(Decision, body ?? {}).note);
  }

  @Post('requests/:id/reject')
  @HttpCode(200)
  reject(@Param('id') id: string, @Body() body: unknown) {
    return this.leave.decide(currentContext(), parse(Id, id), 'rejected', parse(Decision, body ?? {}).note);
  }

  @Post('requests/:id/cancel')
  @HttpCode(200)
  @RequirePermission('hr.leave.write')
  cancel(@Param('id') id: string) {
    return this.leave.cancel(currentContext(), parse(Id, id));
  }

  @Get('balances')
  balances(@Query() query: unknown) {
    return this.leave.balances(currentContext(), parse(BalanceQuery, query));
  }
}
