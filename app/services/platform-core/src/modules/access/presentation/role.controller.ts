import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { Permission } from '@erp/contracts';
import { currentContext } from '@erp/nest-platform';
import { z } from 'zod';
import { parse } from '../../../shared/errors';
import { ROLES, type Roles } from '../application/roles';

const Id = z.string().uuid();
const RoleBody = z.object({
  name: z.string().trim().min(1).max(100),
  permissions: z.array(Permission).max(500),
}).strict();

/** The caller's own tenant's roles; tenant-admin only. */
@Controller('roles')
export class RoleController {
  constructor(@Inject(ROLES) private readonly roles: Roles) {}

  @Get()
  list() {
    return this.roles.list(currentContext());
  }

  @Get('permissions')
  grantable() {
    return this.roles.grantable(currentContext());
  }

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown) {
    const { name, permissions } = parse(RoleBody, body);
    return this.roles.create(currentContext(), name, permissions);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: unknown) {
    const { name, permissions } = parse(RoleBody, body);
    return this.roles.update(currentContext(), parse(Id, id), name, permissions);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string) {
    return this.roles.remove(currentContext(), parse(Id, id));
  }
}
