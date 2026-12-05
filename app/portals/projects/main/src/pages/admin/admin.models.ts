export type Scope = 'self' | 'department' | 'tenant';
export const SCOPES: { label: string; value: Scope }[] = [
    { label: 'Self', value: 'self' },
    { label: 'Department', value: 'department' },
    { label: 'Whole tenant', value: 'tenant' }
];
export interface Assignment { roleId: string; roleName: string; scope: Scope }
export interface TenantUser {
    id: string; email: string; firstName: string; lastName: string; status: 'active' | 'disabled'; createdAt: string; roles: Assignment[];
}
/** A user as the Users table shows it: display name, and role names for search. */
export type UserRow = TenantUser & { name: string; rolesText: string };
export interface Role { id: string; name: string; isSystem: boolean; permissions: string[] }
export interface CatalogModule { code: string; name: string }
