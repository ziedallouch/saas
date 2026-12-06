import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { currentContext, RequireFeature, RequirePermission } from '@erp/nest-platform';
import { z } from 'zod';
import { parse } from '../../../shared/errors';
import { ATTENDANCE, type Attendance } from '../application/attendance';
import { atLeastOne, Day, Id, TimeZone } from './hr.controller';

const Instant = z.string().datetime({ offset: true }).transform((s) => new Date(s));
const Note = z.string().trim().max(2000).nullable();
const Location = z.object({
  latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracy: z.number().min(0).max(1e6).nullable().default(null),
}).strict();
const PunchBody = z.object({ location: Location.nullable().default(null) }).strict().default({});
const Settings = z.object({ timezone: TimeZone, requireLocation: z.boolean(), lateGraceMinutes: z.number().int().min(0).max(120) }).strict();
const MAX_RANGE_DAYS = 92;
const EntryQuery = z.object({ employeeId: Id.optional(), from: Day, to: Day }).strict()
  .refine((q) => q.from <= q.to && (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < MAX_RANGE_DAYS, `from..to: at most ${MAX_RANGE_DAYS} days, in order`);
const NewEntry = z.object({ employeeId: Id, clockIn: Instant, clockOut: Instant, note: Note.default(null) }).strict();
const Correction = z.object({ clockIn: Instant, clockOut: Instant, note: Note }).partial().strict().refine(atLeastOne, 'nothing to change');

// Feature hr.attendance on every route. Reading and correcting also work through the direct-report
// relationship, so those routes declare no permission and the application filters (fail closed).
// Punching is for oneself only, with hr.attendance.write.
@Controller('hr/attendance')
@RequireFeature('hr.attendance')
export class AttendanceController {
  constructor(@Inject(ATTENDANCE) private readonly attendance: Attendance) {}

  /** Readable by anyone entitled: the portal needs requireLocation before a punch. */
  @Get('settings')
  settings() {
    return this.attendance.settings(currentContext());
  }

  /** Tenant scope on hr.attendance.manage, checked in the application. */
  @Put('settings')
  @RequirePermission('hr.attendance.manage')
  saveSettings(@Body() body: unknown) {
    return this.attendance.saveSettings(currentContext(), parse(Settings, body));
  }

  @Get('entries')
  entries(@Query() query: unknown) {
    return this.attendance.entries(currentContext(), parse(EntryQuery, query));
  }

  @Post('clock-in')
  @HttpCode(201)
  @RequirePermission('hr.attendance.write')
  clockIn(@Body() body: unknown) {
    return this.attendance.clockIn(currentContext(), parse(PunchBody, body ?? {}).location);
  }

  @Post('clock-out')
  @HttpCode(200)
  @RequirePermission('hr.attendance.write')
  clockOut(@Body() body: unknown) {
    return this.attendance.clockOut(currentContext(), parse(PunchBody, body ?? {}).location);
  }

  @Post('entries')
  @HttpCode(201)
  add(@Body() body: unknown) {
    return this.attendance.add(currentContext(), parse(NewEntry, body));
  }

  @Patch('entries/:id')
  correct(@Param('id') id: string, @Body() body: unknown) {
    return this.attendance.correct(currentContext(), parse(Id, id), parse(Correction, body));
  }

  @Delete('entries/:id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    await this.attendance.remove(currentContext(), parse(Id, id));
  }
}
