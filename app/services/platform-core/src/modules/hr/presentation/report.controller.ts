import { Controller, Get, Inject, Query } from '@nestjs/common';
import { currentContext, RequireFeature } from '@erp/nest-platform';
import { parse } from '../../../shared/errors';
import { REPORT, type Report } from '../application/report';
import { PlanQuery } from './planning.controller';

// Needs hr.attendance (here) and hr.planning (checked in the application: the guard takes one feature).
// No permission: the department-manager relationship also opens it, so the application filters (fail closed).
@Controller('hr/report')
@RequireFeature('hr.attendance')
export class ReportController {
  constructor(@Inject(REPORT) private readonly report: Report) {}

  @Get()
  get(@Query() query: unknown) {
    return this.report.report(currentContext(), parse(PlanQuery, query));
  }
}
