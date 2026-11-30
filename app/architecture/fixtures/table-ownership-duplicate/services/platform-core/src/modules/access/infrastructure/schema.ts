import { pgSchema } from 'drizzle-orm/pg-core';
const platform = pgSchema('platform');
export const role = platform.table('role', {});
