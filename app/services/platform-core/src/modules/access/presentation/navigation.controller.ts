import { Controller, Get, Inject } from '@nestjs/common';
import { currentContext } from '@erp/nest-platform';
import { CALLER_NAVIGATION, type CallerNavigation } from '../application/navigation';

@Controller('me')
export class NavigationController {
  constructor(@Inject(CALLER_NAVIGATION) private readonly callerNavigation: CallerNavigation) {}

  /** GET /me/navigation (Documentation §11; the gateway serves it as /api/me/navigation). */
  @Get('navigation')
  mine() {
    return this.callerNavigation(currentContext());
  }
}
