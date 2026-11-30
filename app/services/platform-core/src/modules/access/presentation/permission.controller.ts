import { Controller, Get, Inject } from '@nestjs/common';
import { currentContext } from '@erp/nest-platform';
import { CALLER_PERMISSIONS, type CallerPermissions } from '../application/caller-permissions';

@Controller()
export class PermissionController {
  constructor(@Inject(CALLER_PERMISSIONS) private readonly callerPermissions: CallerPermissions) {}

  /** The gateway's fallback on a Redis miss for tenant:{id}:user:{uid}:perms. */
  @Get('permissions')
  mine() {
    return this.callerPermissions(currentContext());
  }
}
