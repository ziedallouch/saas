import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { PlatformRole } from '@erp/contracts';
import { currentContext } from '@erp/nest-platform';
import { z } from 'zod';
import { parse } from '../../../shared/errors';
import { STAFF, type Staff } from '../application/staff';

const Id = z.string().uuid();
const Name = z.string().trim().min(1).max(100);
const Roles = z.array(PlatformRole).min(1).max(PlatformRole.options.length).transform((r) => [...new Set(r)]);
const CreateStaff = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  firstName: Name,
  lastName: Name,
  password: z.string().min(8).max(256),
  roles: Roles,
}).strict();
const SetRoles = z.object({ roles: Roles }).strict();
const SetStatus = z.object({ status: z.enum(['active', 'disabled']) }).strict();

/** Platform staff logins (the subscription portal's users); super-admin only. */
@Controller('admin/staff')
export class StaffController {
  constructor(@Inject(STAFF) private readonly staff: Staff) {}

  @Get()
  list() {
    return this.staff.list(currentContext());
  }

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown) {
    return this.staff.create(currentContext(), parse(CreateStaff, body));
  }

  @Put(':id/roles')
  setRoles(@Param('id') id: string, @Body() body: unknown) {
    return this.staff.setRoles(currentContext(), parse(Id, id), parse(SetRoles, body).roles);
  }

  @Put(':id/status')
  setStatus(@Param('id') id: string, @Body() body: unknown) {
    return this.staff.setStatus(currentContext(), parse(Id, id), parse(SetStatus, body).status);
  }
}
