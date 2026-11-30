import { Controller, Get, Inject } from '@nestjs/common';
import { currentContext } from '@erp/nest-platform';
import { apiError } from '../../../shared/errors';
import { UNASSIGNED_FEATURES, type UnassignedFeatures } from '../application/unassigned-features';

// Under the catalog's path, but a commerce question: it needs pack data (spec §4).
@Controller('admin/catalog')
export class UnassignedController {
  constructor(@Inject(UNASSIGNED_FEATURES) private readonly unassigned: UnassignedFeatures) {}

  @Get('unassigned-features')
  list() {
    if (!currentContext().platform) throw apiError(403, 'PERMISSION_DENIED', 'platform users only');
    return this.unassigned();
  }
}
