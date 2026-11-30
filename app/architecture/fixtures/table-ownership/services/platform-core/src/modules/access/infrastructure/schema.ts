import { pgSchema } from 'drizzle-orm/pg-core';
export const tenant = pgSchema('platform').table('tenant', {});
