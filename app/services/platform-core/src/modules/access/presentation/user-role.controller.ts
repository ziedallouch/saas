import { Body, Controller, Inject, Param, Put } from '@nestjs/common';
import { currentContext } from '@erp/nest-platform';
import { z } from 'zod';
import { parse } from '../../../shared/errors';
import { USER_ROLES, type UserRoles } from '../application/user-roles';

const Id = z.string().uuid();
const Body_ = z.object({
  roles: z.array(z.object({ roleId: z.string().uuid(), scope: z.enum(['self', 'department', 'tenant']) }).strict()).max(100)
    .refine((r) => new Set(r.map((x) => x.roleId)).size === r.length, 'duplicate roleId'),
}).strict();

/** Sets a user's roles in the caller's tenant; tenant-admin only. */
@Controller('users')
export class UserRoleController {
  constructor(@Inject(USER_ROLES) private readonly userRoles: UserRoles) {}

  @Put(':id/roles')
  set(@Param('id') id: string, @Body() body: unknown) {
    return this.userRoles.set(currentContext(), parse(Id, id), parse(Body_, body).roles);
  }
}
