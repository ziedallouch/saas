import { Controller, Get, Inject } from '@nestjs/common';
import { currentContext } from '@erp/nest-platform';
import { apiError } from '../shared/errors';
import { CatalogService } from './catalog.service';

@Controller()
export class CatalogController {
  constructor(@Inject(CatalogService) private readonly catalog: CatalogService) {}

  /** Any verified caller: the tenant portal needs the full list to grey out what it lacks. */
  @Get('catalog')
  modules() {
    return this.catalog.modules();
  }

  @Get('admin/catalog/unassigned-features')
  unassigned() {
    if (!currentContext().platform) throw apiError(403, 'PERMISSION_DENIED', 'platform users only');
    return this.catalog.unassigned();
  }
}
