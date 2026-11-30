import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { ApiError, ErrorCode } from '@erp/contracts';
import { TenantContextError } from '@erp/nest-platform';
import type { Response } from 'express';
import type { z } from 'zod';

/** Every error leaves in the shared ApiError envelope from @erp/contracts. */
export const apiError = (status: number, code: ErrorCode, message: string) =>
  new HttpException({ error: { code, message } } satisfies ApiError, status);

/** Validates untrusted input (body, path) — 400 INVALID_REQUEST with zod's messages. */
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw apiError(400, 'INVALID_REQUEST', r.error.issues.map((i) => i.message).join('; '));
  return r.data;
}

@Catch(TenantContextError)
export class TenantContextErrorFilter implements ExceptionFilter {
  catch(e: TenantContextError, host: ArgumentsHost) {
    const body: ApiError = { error: { code: 'CONTEXT_INVALID', message: e.message } };
    host.switchToHttp().getResponse<Response>().status(403).json(body);
  }
}
