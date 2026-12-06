import { HttpErrorResponse } from '@angular/common/http';

/** The API's own message, as-is (400/403/404/409 explain themselves). A missing feature or permission gets a plain sentence. */
export function apiMessage(e: unknown): string {
    if (!(e instanceof HttpErrorResponse)) return String(e);
    const err = e.error?.error;
    if (err?.code === 'FEATURE_NOT_ENTITLED') return 'This feature is not in your pack. Contact your provider to add it.';
    if (err?.code === 'PERMISSION_DENIED') return `You do not have access to this (${err.message}).`;
    return err?.message ?? `request failed (${e.status})`;
}
