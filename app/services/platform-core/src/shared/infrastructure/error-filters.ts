import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import type { ApiError } from '@erp/contracts';
import { TenantContextError } from '@erp/nest-platform';
import type { Response } from 'express';
import { AppError } from '../errors';

/** Every error leaves in the shared ApiError envelope from @erp/contracts. */
@Catch(AppError)
export class AppErrorFilter implements ExceptionFilter {
  catch(e: AppError, host: ArgumentsHost) {
    const body: ApiError = { error: { code: e.code, message: e.message } };
    host.switchToHttp().getResponse<Response>().status(e.status).json(body);
  }
}

@Catch(TenantContextError)
export class TenantContextErrorFilter implements ExceptionFilter {
  catch(e: TenantContextError, host: ArgumentsHost) {
    const body: ApiError = { error: { code: 'CONTEXT_INVALID', message: e.message } };
    host.switchToHttp().getResponse<Response>().status(403).json(body);
  }
}
