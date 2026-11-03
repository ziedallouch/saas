import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import type { ErpContext } from '@erp/contracts';
import { TenantStatus } from '@erp/contracts';
import { currentContext } from '@erp/nest-platform';
import { z } from 'zod';
import { apiError } from '../errors';
import { TenantService } from './tenant.service';

const CreateTenant = z.object({ name: z.string().trim().min(1).max(200) }).strict();
const SetStatus = z.object({ status: TenantStatus }).strict();

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw apiError(400, 'INVALID_REQUEST', r.error.issues.map((i) => i.message).join('; '));
  return r.data;
}

/** Admin routes act on exactly the tenant the gateway put in the envelope — never another. */
function adminFor(id: string): ErpContext {
  const ctx = currentContext();
  if (!ctx.platform || ctx.platform.actingOnTenantId !== id) {
    throw apiError(403, 'CONTEXT_INVALID', 'admin route requires actingOnTenantId matching the path');
  }
  return ctx;
}

@Controller()
export class TenantController {
  constructor(@Inject(TenantService) private readonly tenants: TenantService) {}

  @Get('tenant')
  own() {
    return this.tenants.get(currentContext());
  }

  @Post('admin/tenants')
  @HttpCode(201)
  create(@Body() body: unknown) {
    return this.tenants.create(currentContext(), parse(CreateTenant, body).name);
  }

  @Get('admin/tenants/:id')
  one(@Param('id') id: string) {
    return this.tenants.get(adminFor(id));
  }

  @Put('admin/tenants/:id/status')
  setStatus(@Param('id') id: string, @Body() body: unknown) {
    return this.tenants.setStatus(adminFor(id), parse(SetStatus, body).status);
  }
}
