import { pgSchema } from 'drizzle-orm/pg-core';
export const tenantUser = pgSchema('platform').table('tenant_user', {});
