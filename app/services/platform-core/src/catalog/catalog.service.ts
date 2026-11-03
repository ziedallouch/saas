import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';

// The catalog is global (migration platform/0003): no tenant_id, no RLS, so it is read
// straight from the erp_app pool, not through TenantConnectionProvider. No app.tenant_id is
// set here, so any tenant-scoped table read on this path returns nothing — fail closed.
//
// Read-only on purpose: modules and features are registered by the manifest migration step
// (Documentation §7b), never by hand in the portal; packs belong to the Pack Service.

export interface CatalogFeature { code: string; name: string; status: 'active' | 'deprecated'; requires: string[] }
export interface CatalogModule { code: string; name: string; features: CatalogFeature[] }

@Injectable()
export class CatalogService {
  constructor(@Inject(Pool) private readonly db: Pool) {}

  async modules(): Promise<CatalogModule[]> {
    const { rows } = await this.db.query(`
      SELECT m.code, m.name,
             COALESCE(json_agg(json_build_object(
               'code', f.code, 'name', f.name, 'status', f.status,
               'requires', ARRAY(SELECT r.code FROM platform.feature_prerequisite p
                                 JOIN platform.feature r ON r.id = p.requires_feature_id
                                 WHERE p.feature_id = f.id ORDER BY r.code))
             ORDER BY f.code) FILTER (WHERE f.id IS NOT NULL), '[]') AS features
      FROM platform.module m LEFT JOIN platform.feature f ON f.module_id = m.id
      GROUP BY m.id ORDER BY m.code`);
    return rows;
  }

  /** §7b: active features in no published pack version — shipped, but nobody can buy them. */
  async unassigned(): Promise<Pick<CatalogFeature, 'code' | 'name'>[]> {
    const { rows } = await this.db.query(`
      SELECT f.code, f.name FROM platform.feature f
      WHERE f.status = 'active' AND NOT EXISTS (
        SELECT 1 FROM platform.pack_feature pf JOIN platform.pack_version v ON v.id = pf.pack_version_id
        WHERE pf.feature_id = f.id AND v.published_at IS NOT NULL)
      ORDER BY f.code`);
    return rows;
  }
}
