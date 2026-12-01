import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { currentContext } from '@erp/nest-platform';
import { z } from 'zod';
import { parse } from '../../../shared/errors';
import { TENANT_USERS, type TenantUsers } from '../application/tenant-users';

const Id = z.string().uuid();
const Name = z.string().trim().min(1).max(100);
const CreateUser = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  firstName: Name,
  lastName: Name,
  password: z.string().min(8).max(256),
}).strict();
const SetStatus = z.object({ status: z.enum(['active', 'disabled']) }).strict();

/** The caller's own tenant's users; tenant-admin only. Role assignment lives in access. */
@Controller('users')
export class UserController {
  constructor(@Inject(TENANT_USERS) private readonly users: TenantUsers) {}

  @Get()
  list() {
    return this.users.list(currentContext());
  }

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown) {
    return this.users.create(currentContext(), parse(CreateUser, body));
  }

  @Put(':id/status')
  setStatus(@Param('id') id: string, @Body() body: unknown) {
    return this.users.setStatus(currentContext(), parse(Id, id), parse(SetStatus, body).status);
  }
}
