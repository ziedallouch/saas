import { PlatformRole } from '@erp/contracts';
import { apiError, AppError } from '../../../shared/errors';
import type { IdentityProvider, NewStaffUser, StaffUser, TenantAdminRef } from '../application/identity-provider';

// Keycloak is a pure IdP (Task_Plan decisions): platform-core only creates the tenant's group,
// its first tenant-admin and its plain users there, and enables or disables them. Nothing
// commercial is ever written to Keycloak.
//
// Calls the admin REST API as the confidential client's service account
// (realm-management: manage-users, view-realm).
// shortcut: manage-users can grant any realm role, platform roles included; restrict the
// service account with fine-grained admin permissions before a shared realm goes live.

export class KeycloakAdmin implements IdentityProvider {
  constructor(
    private readonly url: string, // e.g. http://127.0.0.1:58080
    private readonly realm: string,
    private readonly clientId: string,
    private readonly secret: string,
  ) {}

  /**
   * Group /tenants/<tenantId> carrying the tenant_id attribute, and one tenant-admin user in it.
   * Idempotent, so a failed provisioning can be retried. Refuses an existing user who is in
   * any other group or holds a platform role: a user never holds both (Task_Plan decisions),
   * and a user in two tenant groups would get one tenant_id silently.
   */
  async provisionTenantAdmin(tenantId: string, email: string): Promise<TenantAdminRef> {
    const token = await this.token();
    const api = (path: string, init: RequestInit = {}) => this.admin(token, path, init);
    const groupId = await this.tenantGroup(api, tenantId);

    const [existing] = await (await api(`/users?exact=true&username=${encodeURIComponent(email)}`)).json();
    let userId: string = existing?.id;
    if (existing) {
      const groups: { id: string }[] = await (await api(`/users/${userId}/groups`)).json();
      const roles: { name: string }[] = await (await api(`/users/${userId}/role-mappings/realm`)).json();
      if (groups.some((g) => g.id !== groupId) || roles.some((r) => PlatformRole.safeParse(r.name).success)) {
        throw apiError(409, 'CONFLICT', `user ${email} already exists outside this tenant`);
      }
      if (!groups.length) await api(`/users/${userId}/groups/${groupId}`, { method: 'PUT' });
    } else {
      const res = await api('/users', {
        method: 'POST',
        body: JSON.stringify({
          username: email, email, enabled: true,
          // No password is set here: the user chooses one through Keycloak's action email.
          requiredActions: ['VERIFY_EMAIL', 'UPDATE_PASSWORD'],
          groups: [`/tenants/${tenantId}`],
        }),
      });
      userId = idFrom(res);
    }
    const role = await (await api('/roles/tenant-admin')).json();
    await api(`/users/${userId}/role-mappings/realm`, { method: 'POST', body: JSON.stringify([role]) });
    return { userId, username: email, created: !existing };
  }

  /** A plain tenant user: in the tenant's group, no realm role, a password changed at first sign-in. */
  async createTenantUser(tenantId: string, u: { email: string; firstName: string; lastName: string; password: string }): Promise<string> {
    const token = await this.token();
    const api = (path: string, init: RequestInit = {}) => this.admin(token, path, init);
    await this.tenantGroup(api, tenantId);
    const res = await api('/users', {
      method: 'POST',
      body: JSON.stringify({
        username: u.email, email: u.email, firstName: u.firstName, lastName: u.lastName, enabled: true,
        groups: [`/tenants/${tenantId}`],
        credentials: [{ type: 'password', value: u.password, temporary: true }],
      }),
    }).catch((e) => {
      if (e instanceof AppError && e.status === 409) throw apiError(409, 'CONFLICT', `a user with email ${u.email} already exists`);
      throw e;
    });
    return idFrom(res);
  }

  /** Disabling also ends the user's sessions, so a signed-in user cannot refresh. */
  async setUserEnabled(userId: string, enabled: boolean): Promise<void> {
    const token = await this.token();
    // The full representation back, not a partial one: with the declarative user profile
    // (Keycloak 24+) missing attributes may be cleared or the update refused.
    const user = await (await this.admin(token, `/users/${userId}`, {})).json();
    await this.admin(token, `/users/${userId}`, { method: 'PUT', body: JSON.stringify({ ...user, enabled }) });
    if (!enabled) await this.admin(token, `/users/${userId}/logout`, { method: 'POST' });
  }

  async listStaff(): Promise<StaffUser[]> {
    const token = await this.token();
    const byId = new Map<string, StaffUser>();
    for (const role of PlatformRole.options) {
      // shortcut: one page of 1000 per role; page through first/max if staff ever outgrows it.
      const users: KcUser[] = await (await this.admin(token, `/roles/${role}/users?first=0&max=1000`, {})).json();
      for (const u of users) {
        const s = byId.get(u.id) ?? { id: u.id, email: u.email ?? u.username, firstName: u.firstName ?? '', lastName: u.lastName ?? '', enabled: u.enabled, roles: [] };
        s.roles.push(role);
        byId.set(u.id, s);
      }
    }
    return [...byId.values()].sort((a, b) => a.email.localeCompare(b.email));
  }

  async staffUser(userId: string): Promise<StaffUser | undefined> {
    const s = (await this.listStaff()).find((u) => u.id === userId);
    if (!s) return undefined;
    const groups: unknown[] = await (await this.admin(await this.token(), `/users/${userId}/groups`, {})).json();
    return groups.length ? undefined : s;
  }

  async createStaff(u: NewStaffUser): Promise<string> {
    const token = await this.token();
    const res = await this.admin(token, '/users', {
      method: 'POST',
      body: JSON.stringify({
        username: u.email, email: u.email, firstName: u.firstName, lastName: u.lastName, enabled: true,
        credentials: [{ type: 'password', value: u.password, temporary: true }],
      }),
    }).catch((e) => {
      if (e instanceof AppError && e.status === 409) throw apiError(409, 'CONFLICT', `a user with email ${u.email} already exists`);
      throw e;
    });
    const id = idFrom(res);
    try {
      await this.admin(token, `/users/${id}/role-mappings/realm`, { method: 'POST', body: JSON.stringify(await this.roles(token, u.roles)) });
    } catch (e) {
      // A login without its roles is no use and would block the email: remove it.
      await this.admin(token, `/users/${id}`, { method: 'DELETE' }).catch(() => {});
      throw e;
    }
    return id;
  }

  /** Removing a role also ends the user's sessions, so it cannot outlive the token's lifetime. */
  async setStaffRoles(userId: string, roles: PlatformRole[]): Promise<void> {
    const token = await this.token();
    const path = `/users/${userId}/role-mappings/realm`;
    const held: { name: string }[] = (await (await this.admin(token, path, {})).json())
      .filter((r: { name: string }) => PlatformRole.safeParse(r.name).success);
    const remove = held.filter((r) => !roles.includes(r.name as PlatformRole));
    const add = roles.filter((r) => !held.some((h) => h.name === r));
    if (add.length) await this.admin(token, path, { method: 'POST', body: JSON.stringify(await this.roles(token, add)) });
    if (remove.length) {
      await this.admin(token, path, { method: 'DELETE', body: JSON.stringify(remove) });
      await this.admin(token, `/users/${userId}/logout`, { method: 'POST' });
    }
  }

  private roles(token: string, names: PlatformRole[]) {
    return Promise.all(names.map(async (n) => (await this.admin(token, `/roles/${n}`, {})).json()));
  }

  private async tenantGroup(api: (p: string, i?: RequestInit) => Promise<Response>, tenantId: string): Promise<string> {
    const parent = await (await api('/group-by-path/tenants')).json();
    const res = await api(`/groups/${parent.id}/children`, {
      method: 'POST',
      body: JSON.stringify({ name: tenantId, attributes: { tenant_id: [tenantId] } }),
    }).catch((e) => { if (e instanceof AppError && e.status === 409) return null; throw e; });
    if (res) return idFrom(res);
    return (await (await api(`/group-by-path/tenants/${tenantId}`)).json()).id;
  }

  private async token(): Promise<string> {
    const res = await this.fetch(`${this.url}/realms/${this.realm}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: this.clientId, client_secret: this.secret }),
    });
    return (await res.json()).access_token;
  }

  private admin(token: string, path: string, init: RequestInit) {
    return this.fetch(`${this.url}/admin/realms/${this.realm}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    });
  }

  /** Any non-2xx is the identity provider's failure: 503, except a 409 the caller may handle. */
  private async fetch(url: string, init: RequestInit): Promise<Response> {
    const res = await fetch(url, init).catch((e) => {
      throw apiError(503, 'UNAVAILABLE', `identity provider unreachable: ${e.message}`);
    });
    if (res.ok) return res;
    if (res.status === 409) throw apiError(409, 'CONFLICT', 'already exists in the identity provider');
    throw apiError(503, 'UNAVAILABLE', `identity provider answered ${res.status} to ${init.method ?? 'GET'} ${new URL(url).pathname}`);
  }
}

interface KcUser { id: string; username: string; email?: string; firstName?: string; lastName?: string; enabled: boolean }

const idFrom = (res: Response) => res.headers.get('location')!.split('/').pop()!;
