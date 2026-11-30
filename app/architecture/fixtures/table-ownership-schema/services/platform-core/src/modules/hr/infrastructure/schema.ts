import { pgSchema } from 'drizzle-orm/pg-core';
const hr = pgSchema('hr');
export const role = hr.table('role', {});
