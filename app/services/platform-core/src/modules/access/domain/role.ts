// Tenant roles (Documentation §10): a tenant-admin composes custom roles from permissions.

export interface Role { id: string; name: string; isSystem: boolean; permissions: string[] }

/** System roles are the module defaults every tenant starts with; copy one to customize it. */
export const isChangeable = (role: { isSystem: boolean }) => !role.isSystem;

/**
 * The requested permissions that may not be granted. Only declared, active ones may be newly
 * granted (§10); one deprecated later stays in existing roles — tenant configuration is never
 * stripped.
 */
export const ungrantable = (wanted: string[], active: string[]) => wanted.filter((p) => !active.includes(p));
