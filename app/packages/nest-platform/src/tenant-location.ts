export interface TenantLocation {
  mode: 'shared' | 'dedicated';
  server: string | null;
  dbName: string | null;
}

export const dbNameFor = (tenantId: string): string => 'erp_t_' + tenantId.replaceAll('-', '');

export function databaseUrl(baseUrl: string, dbName: string): string {
  const u = new URL(baseUrl);
  u.pathname = '/' + dbName;
  return u.toString();
}
