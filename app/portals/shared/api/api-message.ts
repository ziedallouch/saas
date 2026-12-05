import { HttpErrorResponse } from '@angular/common/http';

/** The API's own message, as-is (403/409 explain themselves). */
export function apiMessage(e: unknown) {
    return e instanceof HttpErrorResponse ? (e.error?.error?.message ?? `request failed (${e.status})`) : String(e);
}
