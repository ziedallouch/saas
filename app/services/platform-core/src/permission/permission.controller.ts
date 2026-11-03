import { Controller, Get, Inject } from '@nestjs/common';
import { currentContext } from '@erp/nest-platform';
import { PermissionService } from './permission.service';

@Controller()
export class PermissionController {
  constructor(@Inject(PermissionService) private readonly perms: PermissionService) {}

  /** The gateway's fallback on a Redis miss for tenant:{id}:user:{uid}:perms. */
  @Get('permissions')
  mine() {
    return this.perms.forCaller(currentContext());
  }
}
