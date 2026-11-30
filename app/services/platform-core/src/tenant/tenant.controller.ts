import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import type { ErpContext } from '@erp/contracts';
import { TenantStatus } from '@erp/contracts';
import { currentContext } from '@erp/nest-platform';
import { z } from 'zod';
import { apiError, parse } from '../shared/errors';
import { ProvisioningService } from './provisioning.service';
import { TenantService } from './tenant.service';

const CreateTenant = z.object({ name: z.string().trim().min(1).max(200) }).strict();
const SetStatus = z.object({ status: TenantStatus }).strict();
const Email = z.string().trim().toLowerCase().email().max(254);
const AdminUser = z.object({ email: Email }).strict();
const Provision = CreateTenant.extend({ packVersionId: z.string().uuid(), adminEmail: Email }).strict();

/** Admin routes act on exactly the tenant the gateway put in the envelope — never another. */
export function adminFor(id: string): ErpContext {
  const ctx = currentContext();
  if (!ctx.platform || ctx.platform.actingOnTenantId !== id) {
    throw apiError(403, 'CONTEXT_INVALID', 'admin route requires actingOnTenantId matching the path');
  }
  return ctx;
}

@Controller()
export class TenantController {
  constructor(
    @Inject(TenantService) private readonly tenants: TenantService,
    @Inject(ProvisioningService) private readonly provisioning: ProvisioningService,
  ) {}

  @Get('tenant')
  own() {
    return this.tenants.get(currentContext());
  }

  @Post('admin/tenants')
  @HttpCode(201)
  create(@Body() body: unknown) {
    return this.tenants.create(currentContext(), parse(CreateTenant, body).name);
  }

  /** Signup: tenant + initial subscription + Keycloak group and first tenant-admin. */
  @Post('admin/tenants/provision')
  @HttpCode(201)
  provision(@Body() body: unknown) {
    const b = parse(Provision, body);
    return this.provisioning.provision(currentContext(), b.name, b.packVersionId, b.adminEmail);
  }

  @Post('admin/tenants/:id/admin-user')
  @HttpCode(201)
  adminUser(@Param('id') id: string, @Body() body: unknown) {
    return this.provisioning.provisionAdmin(adminFor(id), parse(AdminUser, body).email);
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
