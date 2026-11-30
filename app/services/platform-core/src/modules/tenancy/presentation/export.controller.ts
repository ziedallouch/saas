import { once } from 'node:events';
import { Controller, Get, Inject, Logger, Param, Res } from '@nestjs/common';
import type { ErpContext } from '@erp/contracts';
import { currentContext, exportTenant, TenantConnectionProvider } from '@erp/nest-platform';
import type { Response } from 'express';
import { apiError } from '../../../shared/errors';
import { adminFor } from '../../../shared/presentation/admin-for';
import { requirePlatformRole } from '../../../shared/platform-role';

// Streams the per-tenant export (exportTenant). Storage and the emailed link at soft-delete
// are the next task; this is the download.

@Controller()
export class ExportController {
  private readonly log = new Logger(ExportController.name);

  constructor(@Inject(TenantConnectionProvider) private readonly db: TenantConnectionProvider) {}

  /** The tenant-admin's own dump (Documentation §8: the paid dump feature). */
  @Get('export')
  own(@Res() res: Response) {
    const ctx = currentContext();
    if (!ctx.tenant?.admin) throw apiError(403, 'PERMISSION_DENIED', 'requires tenant-admin');
    return this.stream(ctx, ctx.tenant.tenantId, res);
  }

  /** Staff, on one tenant: a full copy of tenant data, so super-admin only. Logged as admin access. */
  @Get('admin/tenants/:id/export')
  forTenant(@Param('id') id: string, @Res() res: Response) {
    const ctx = adminFor(id);
    requirePlatformRole(ctx, ['super-admin']);
    return this.stream(ctx, id, res);
  }

  private async stream(ctx: ErpContext, tenantId: string, res: Response) {
    res.status(200).set({
      'content-type': 'application/x-ndjson',
      'content-disposition': `attachment; filename="tenant-${tenantId}-${new Date().toISOString().slice(0, 10)}.ndjson"`,
    });
    // A client that leaves mid-export must not hold the snapshot transaction open forever.
    const closed = new Promise<never>((_, fail) => res.once('close', () => fail(new Error('client disconnected'))));
    closed.catch(() => {}); // 'close' also fires after a normal end
    const write = async (line: string) => {
      if (!res.write(line)) await Promise.race([once(res, 'drain'), closed]);
    };
    try {
      await exportTenant(this.db, ctx, write);
      res.end();
    } catch (e) {
      // Headers are gone: cut the connection, so the file has no trailer and reads as incomplete.
      this.log.error(`export of ${tenantId} failed: ${(e as Error).message}`);
      res.destroy(e as Error);
    }
  }
}
