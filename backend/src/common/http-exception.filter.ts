import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';

/**
 * Formats every error as `{ statusCode, timestamp, path, message }`.
 *
 * - HttpExceptions keep their status. Validation errors (an array of
 *   messages) are joined into one readable string.
 * - Anything else (a bug, a database error that a service did not map) becomes
 *   a generic 500. Details are logged server-side by error name and stack
 *   frames only, because error messages can contain record values.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request & { requestId?: string }>();

    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Something went wrong. Please try again.';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      message = HttpExceptionFilter.messageOf(exception);
    } else {
      const name = exception instanceof Error ? exception.name : typeof exception;
      const frames = exception instanceof Error ? (exception.stack ?? '').split('\n').slice(1, 6).join('\n') : '';
      this.logger.error(`Unhandled ${name} on ${request.method} ${request.path} req=${request.requestId ?? '-'}\n${frames}`);
    }

    if (response.headersSent) {
      return;
    }
    response.status(status).json({
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.path,
      message,
    });
  }

  private static messageOf(exception: HttpException): string {
    const body = exception.getResponse();
    if (typeof body === 'string') return body;
    if (body && typeof body === 'object' && 'message' in body) {
      const value = (body as { message: unknown }).message;
      if (Array.isArray(value)) return value.map(String).join('; ');
      if (typeof value === 'string') return value;
    }
    return exception.message;
  }
}
