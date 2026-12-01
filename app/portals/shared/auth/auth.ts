import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { from, switchMap, tap } from 'rxjs';
import Keycloak from 'keycloak-js';

// Local dev endpoints. shortcut: hard-coded for localhost, move to a runtime config when the portals are deployed.
export const KEYCLOAK_URL = 'http://localhost:58080';
export const GATEWAY_URL = 'http://localhost:8081';

/** Which identities an app serves: staff (platform roles) or tenant users (tenant_id). Never both — same rule as the gateway. */
export type PortalKind = 'platform' | 'tenant';

const PLATFORM_ROLES = ['super-admin', 'product-admin', 'pricing-admin', 'support', 'support-write'];

let keycloak: Keycloak;
let ready: Promise<unknown>;

/** Runs before the app starts: no session → redirect to Keycloak (Authorization Code + PKCE). Tokens stay in memory. */
export function initAuth(clientId: string) {
    keycloak = new Keycloak({ url: KEYCLOAK_URL, realm: 'erp', clientId });
    return (ready = keycloak.init({ onLoad: 'login-required', pkceMethod: 'S256', checkLoginIframe: false }));
}

/** For route guards. Do not enable blocking initial navigation: it runs alongside the initializers and restores the #code= fragment keycloak-js just removed. */
export const authReady = () => ready;

export function currentUser() {
    const t = keycloak.tokenParsed as { sub?: string; preferred_username?: string; name?: string; tenant_id?: string; realm_access?: { roles?: string[] } };
    const roles = (t.realm_access?.roles ?? []).filter((r) => PLATFORM_ROLES.includes(r));
    const admin = (t.realm_access?.roles ?? []).includes('tenant-admin');
    return { id: t.sub ?? '', username: t.preferred_username ?? '', name: t.name ?? t.preferred_username ?? '', tenantId: t.tenant_id, roles, admin };
}

/** The UI check only; the gateway enforces the same rule on every call. */
export function userFits(kind: PortalKind) {
    const u = currentUser();
    return kind === 'platform' ? !u.tenantId && u.roles.length > 0 : !!u.tenantId && u.roles.length === 0;
}

export const logout = () => keycloak.logout({ redirectUri: location.origin });

/** Bearer token on gateway calls only (refreshed when under 30s left); a 401 means the session is gone → log in again. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
    if (!req.url.startsWith(GATEWAY_URL)) return next(req);
    return from(keycloak.updateToken(30).catch(() => keycloak.login())).pipe(
        switchMap(() => next(req.clone({ setHeaders: { Authorization: `Bearer ${keycloak.token}` } }))),
        tap({ error: (e) => e instanceof HttpErrorResponse && e.status === 401 && keycloak.login() })
    );
};
