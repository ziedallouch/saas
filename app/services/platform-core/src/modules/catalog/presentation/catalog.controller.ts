import { Controller, Get, Inject } from '@nestjs/common';
import { LIST_MODULES, type ListModules } from '../application/list-modules';

@Controller()
export class CatalogController {
  constructor(@Inject(LIST_MODULES) private readonly listModules: ListModules) {}

  /** Any verified caller: the tenant portal needs the full list to grey out what it lacks. */
  @Get('catalog')
  modules() {
    return this.listModules();
  }
}
