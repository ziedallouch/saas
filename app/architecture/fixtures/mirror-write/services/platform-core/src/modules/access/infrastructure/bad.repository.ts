import { tenantUser } from './schema';

declare const db: { update(t: unknown): unknown };
export const disable = () => db.update(tenantUser);
