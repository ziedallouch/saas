import type { ErrorCode } from '@erp/contracts';
import type { z } from 'zod';

/** An error that leaves as the shared ApiError envelope, with its HTTP status (see AppErrorFilter). */
export class AppError extends Error {
  constructor(readonly status: number, readonly code: ErrorCode, message: string) {
    super(message);
  }
}

export const apiError = (status: number, code: ErrorCode, message: string) => new AppError(status, code, message);

/** Validates untrusted input (body, path) — 400 INVALID_REQUEST with zod's messages. */
export function parse<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw apiError(400, 'INVALID_REQUEST', r.error.issues.map((i) => i.message).join('; '));
  return r.data;
}
