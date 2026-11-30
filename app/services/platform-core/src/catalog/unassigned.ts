import { Controller, Get, Inject, Injectable } from '@nestjs/common';
import { currentContext } from '@erp/nest-platform';
import { Pool } from 'pg';
import { apiError } from '../shared/errors';

// Holder until commerce owns it (spec §4, Task 4): it needs pack data, so it is not catalog's.
// Global tables, read from the erp_app pool like the catalog.

@Injectable()
export class UnassignedService {
  constructor(@Inject(Pool) private readonly db: Pool) {}

  /** §7b: active features in no published pack version — shipped, but nobody can buy them. */
  async unassigned(): Promise<{ code: string; name: string }[]> {
    const { rows } = await this.db.query(`
      SELECT f.code, f.name FROM platform.feature f
      WHERE f.status = 'active' AND NOT EXISTS (
        SELECT 1 FROM platform.pack_feature pf JOIN platform.pack_version v ON v.id = pf.pack_version_id
        WHERE pf.feature_id = f.id AND v.published_at IS NOT NULL)
      ORDER BY f.code`);
    return rows;
  }
}

@Controller('admin/catalog')
export class UnassignedController {
  constructor(@Inject(UnassignedService) private readonly service: UnassignedService) {}

  @Get('unassigned-features')
  unassigned() {
    if (!currentContext().platform) throw apiError(403, 'PERMISSION_DENIED', 'platform users only');
    return this.service.unassigned();
  }
}
