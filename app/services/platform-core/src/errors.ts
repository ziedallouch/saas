import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { ApiError, ErrorCode } from '@erp/contracts';
import { TenantContextError } from '@erp/nest-platform';
import type { Response } from 'express';

/** Every error leaves in the shared ApiError envelope from @erp/contracts. */
export const apiError = (status: number, code: ErrorCode, message: string) =>
  new HttpException({ error: { code, message } } satisfies ApiError, status);

@Catch(TenantContextError)
export class TenantContextErrorFilter implements ExceptionFilter {
  catch(e: TenantContextError, host: ArgumentsHost) {
    const body: ApiError = { error: { code: 'CONTEXT_INVALID', message: e.message } };
    host.switchToHttp().getResponse<Response>().status(403).json(body);
  }
}
