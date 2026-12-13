import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { currentContext, RequireFeature, RequirePermission } from '@erp/nest-platform';
import { z } from 'zod';
import { parse } from '../../../shared/errors';
import { PLANNING, type Planning } from '../application/planning';
import { atLeastOne, Day, Id, Name } from './hr.controller';

const Time = z.string().regex(/^\d{2}:\d{2}$/, 'HH:MM');
const Ranges = z.array(z.object({ start: Time, end: Time }).strict()).max(8);
const Week = z.array(Ranges).length(7);
const NewPattern = z.object({ name: Name, week: Week }).strict();
const PatternChanges = z.object({ name: Name, week: Week }).partial().strict().refine(atLeastOne, 'nothing to change');
const NewHoliday = z.object({ day: Day, name: Name }).strict();
const Year = z.coerce.number().int().min(2000).max(2100);
const MAX_DAYS = 62;
export const PlanQuery = z.object({ from: Day, to: Day, departmentId: Id.optional(), employeeId: Id.optional() }).strict()
  .refine((q) => !!q.departmentId !== !!q.employeeId, 'give one of departmentId or employeeId')
  .refine((q) => q.from <= q.to && (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < MAX_DAYS, `from..to: at most ${MAX_DAYS} days, in order`);
const AssignmentBody = z.object({ employeeId: Id, patternId: Id.nullable(), startDate: Day, endDate: Day.nullable().optional() }).strict();
const DayBody = z.object({ employeeId: Id, date: Day, ranges: Ranges.nullable(), note: z.string().trim().max(500).nullable().default(null) }).strict();
const WeekBody = z.object({ departmentId: Id, weekStart: Day }).strict();

// Feature hr.planning on every route. Patterns are read with hr.planning.read and written with tenant scope on
// hr.planning.write (checked in the application). Everything about one employee also works through the
// department-manager relationship, so those routes declare no permission and the application filters (fail closed).
@Controller('hr/planning')
@RequireFeature('hr.planning')
export class PlanningController {
  constructor(@Inject(PLANNING) private readonly planning: Planning) {}

  @Get('patterns')
  @RequirePermission('hr.planning.read')
  patterns() {
    return this.planning.patterns(currentContext());
  }

  @Post('patterns')
  @HttpCode(201)
  @RequirePermission('hr.planning.write')
  createPattern(@Body() body: unknown) {
    return this.planning.createPattern(currentContext(), parse(NewPattern, body));
  }

  @Patch('patterns/:id')
  @RequirePermission('hr.planning.write')
  updatePattern(@Param('id') id: string, @Body() body: unknown) {
    return this.planning.updatePattern(currentContext(), parse(Id, id), parse(PatternChanges, body));
  }

  @Delete('patterns/:id')
  @HttpCode(204)
  @RequirePermission('hr.planning.write')
  async deletePattern(@Param('id') id: string) {
    await this.planning.deletePattern(currentContext(), parse(Id, id));
  }

  @Get('holidays')
  @RequirePermission('hr.planning.read')
  holidays(@Query('year') year: unknown) {
    return this.planning.holidays(currentContext(), parse(Year, year));
  }

  @Post('holidays')
  @HttpCode(201)
  @RequirePermission('hr.planning.write')
  createHoliday(@Body() body: unknown) {
    return this.planning.createHoliday(currentContext(), parse(NewHoliday, body));
  }

  @Delete('holidays/:id')
  @HttpCode(204)
  @RequirePermission('hr.planning.write')
  async deleteHoliday(@Param('id') id: string) {
    await this.planning.deleteHoliday(currentContext(), parse(Id, id));
  }

  @Get()
  plan(@Query() query: unknown) {
    return this.planning.plan(currentContext(), parse(PlanQuery, query));
  }

  @Get('assignments')
  assignments(@Query('employeeId') employeeId: unknown) {
    return this.planning.assignments(currentContext(), parse(Id, employeeId));
  }

  @Put('assignments')
  assign(@Body() body: unknown) {
    return this.planning.assign(currentContext(), parse(AssignmentBody, body));
  }

  @Delete('assignments/:id')
  @HttpCode(204)
  async unassign(@Param('id') id: string) {
    await this.planning.unassign(currentContext(), parse(Id, id));
  }

  /** ranges null: the day goes back to the pattern. */
  @Put('days')
  setDay(@Body() body: unknown) {
    return this.planning.setDay(currentContext(), parse(DayBody, body));
  }

  @Post('weeks/confirm')
  @HttpCode(200)
  confirm(@Body() body: unknown) {
    return this.planning.confirmWeek(currentContext(), parse(WeekBody, body));
  }

  @Post('weeks/reopen')
  @HttpCode(200)
  reopen(@Body() body: unknown) {
    return this.planning.reopenWeek(currentContext(), parse(WeekBody, body));
  }
}
