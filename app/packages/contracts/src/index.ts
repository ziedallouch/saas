import { z } from 'zod';

// Server_Architecture.md §3. Zero runtime dependencies beyond zod.

const segment = '[a-z][a-z0-9_]*';

/** `module.resource.action` — locked convention (Task_Plan Phase 3). */
export const PERMISSION_PATTERN = new RegExp(`^${segment}\\.${segment}\\.${segment}$`);
/** `module.feature` — the entitlement unit, e.g. `hr.employee`. */
export const FEATURE_PATTERN = new RegExp(`^${segment}\\.${segment}$`);

export const Permission = z.string().regex(PERMISSION_PATTERN);
export const Feature = z.string().regex(FEATURE_PATTERN);

export const Scope = z.enum(['self', 'department', 'tenant']);
export type Scope = z.infer<typeof Scope>;

export const IsolationMode = z.enum(['shared', 'dedicated']);
export const TenantStatus = z.enum(['active', 'suspended', 'soft_deleted']);
export type TenantStatus = z.infer<typeof TenantStatus>;

export const PlatformRole = z.enum([
  'super-admin',
  'product-admin',
  'pricing-admin',
  'support',
  'support-write',
]);
export type PlatformRole = z.infer<typeof PlatformRole>;

/**
 * A tenant's entitlement, as the gateway caches it (Server_Architecture §4.1 step 6).
 * Produced by erp-platform-core, read by the gateway; services see it only in the envelope.
 */
export const Entitlement = z.object({
  features: z.array(Feature),
  status: TenantStatus,
  isolationMode: IsolationMode,
  packVersion: z.string().uuid().nullable(), // null: no live subscription, so no features
}).strict();
export type Entitlement = z.infer<typeof Entitlement>;
export const entitlementKey = (tenantId: string) => `tenant:${tenantId}:entitlement`;

/**
 * A user's effective permissions in one tenant (§4.1 step 6), cached next to the
 * entitlement under its own key: it busts on role change, not on subscription change.
 */
export const UserPermissions = z.object({
  permissions: z.array(Permission),
  scopes: z.record(Permission, Scope), // most permissive scope per permission, across roles
  departmentId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
}).strict();
export type UserPermissions = z.infer<typeof UserPermissions>;
export const permissionsKey = (tenantId: string, userId: string) => `tenant:${tenantId}:user:${userId}:perms`;

const ModuleCode = z.string().regex(new RegExp(`^${segment}$`));

/**
 * A module's manifest (Documentation §7b), versioned in its repository and synced into the
 * catalog at deploy. A module declares only its own features and permissions.
 */
export const ModuleManifest = z
  .object({
    module: ModuleCode,
    name: z.string().trim().min(1),
    features: z.array(z.object({ code: Feature, name: z.string().trim().min(1), requires: z.array(Feature).default([]) }).strict()),
    permissions: z.array(Permission),
    navigation: z.array(z.unknown()).optional(), // shape settled with GET /api/me/navigation
  })
  .strict()
  .superRefine((m, ctx) => {
    const codes = [...m.features.map((f) => f.code), ...m.permissions];
    for (const c of codes.filter((c) => !c.startsWith(`${m.module}.`))) {
      ctx.addIssue({ code: 'custom', message: `${c} is not in module ${m.module}` });
    }
    for (const c of codes.filter((c, i) => codes.indexOf(c) !== i)) {
      ctx.addIssue({ code: 'custom', message: `${c} is declared twice` });
    }
  });
export type ModuleManifest = z.infer<typeof ModuleManifest>;

export const CONTEXT_VERSION = 1;

export const ErpContextSchema = z
  .object({
    v: z.literal(CONTEXT_VERSION),
    requestId: z.string().min(1),
    issuedAt: z.number().int(),
    expiresAt: z.number().int(),
    subject: z.object({
      userId: z.string().min(1),
      username: z.string(),
    }),
    tenant: z
      .object({
        tenantId: z.string().uuid(),
        isolationMode: IsolationMode,
        status: TenantStatus,
        features: z.array(Feature),
        permissions: z.array(Permission),
        scopes: z.record(Permission, Scope),
        departmentId: z.string().uuid().optional(),
        employeeId: z.string().uuid().optional(),
        // Keycloak `tenant-admin` (Documentation §10): administers the account — roles, users,
        // subscription. Grants NO module permission; those come only from permissions[].
        admin: z.boolean().optional(),
      })
      .strict()
      .optional(),
    platform: z
      .object({
        roles: z.array(PlatformRole).min(1),
        actingOnTenantId: z.string().uuid().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  // The "never both" invariant, enforced at mint time and at every parse.
  .refine((c) => (c.tenant === undefined) !== (c.platform === undefined), {
    message: 'exactly one of tenant or platform must be present',
  })
  .refine((c) => c.expiresAt > c.issuedAt, { message: 'expiresAt must follow issuedAt' });

export type ErpContext = z.infer<typeof ErpContextSchema>;

export const ErrorCode = z.enum([
  'CONTEXT_INVALID',
  'FEATURE_NOT_ENTITLED', // portal: greyed item + upgrade prompt
  'PERMISSION_DENIED', // portal: item hidden. Never collapse with the above.
  'TENANT_INACTIVE',
  'UNAUTHENTICATED',
  'INVALID_REQUEST',
  'NOT_FOUND',
  'CONFLICT', // e.g. a lifecycle transition not allowed from the current state
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export interface ApiError {
  error: { code: ErrorCode; message: string; requestId?: string };
}
