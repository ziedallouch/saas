import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { IsolationMode, TenantStatus } from '@erp/contracts';
import { currentContext } from '@erp/nest-platform';
import { z } from 'zod';
import { adminFor } from '../../../shared/presentation/admin-for';
import { parse } from '../../../shared/errors';
import { CREATE_TENANT, type CreateTenant } from '../application/create-tenant';
import { PROVISIONING, type Provisioning } from '../application/provisioning';
import { TENANT_DIRECTORY, type TenantDirectory } from '../application/tenant-directory';
import { TENANTS, type Tenants } from '../application/tenants';

const CreateTenantBody = z.object({ name: z.string().trim().min(1).max(200), isolationMode: IsolationMode.default('shared') }).strict();
const SetStatus = z.object({ status: TenantStatus }).strict();
const Email = z.string().trim().toLowerCase().email().max(254);
const AdminUser = z.object({ email: Email }).strict();
// A dedicated tenant's admin is added once its database exists (POST .../admin-user), so it may omit the email.
const Provision = CreateTenantBody.extend({ packVersionId: z.string().uuid(), adminEmail: Email.optional() }).strict();

@Controller()
export class TenantController {
  constructor(
    @Inject(TENANTS) private readonly tenants: Tenants,
    @Inject(CREATE_TENANT) private readonly createTenant: CreateTenant,
    @Inject(PROVISIONING) private readonly provisioning: Provisioning,
    @Inject(TENANT_DIRECTORY) private readonly directory: TenantDirectory,
  ) {}

  @Get('tenant')
  own() {
    return this.tenants.get(currentContext());
  }

  /** Every tenant's name and status, for the staff list. */
  @Get('admin/tenants')
  list() {
    return this.directory.list(currentContext());
  }

  @Post('admin/tenants')
  @HttpCode(201)
  create(@Body() body: unknown) {
    const b = parse(CreateTenantBody, body);
    return this.createTenant(currentContext(), b.name, b.isolationMode);
  }

  /** Signup: tenant + initial subscription + Keycloak group and first tenant-admin. */
  @Post('admin/tenants/provision')
  @HttpCode(201)
  provision(@Body() body: unknown) {
    const b = parse(Provision, body);
    return this.provisioning.provision(currentContext(), b.name, b.packVersionId, b.adminEmail, b.isolationMode);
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
