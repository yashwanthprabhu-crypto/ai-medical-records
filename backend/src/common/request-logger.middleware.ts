import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

/**
 * One log line per request, written when the response finishes:
 *   GET /patients 200 12ms req=<request id>
 *
 * Only the path is logged, never the query string or body, because search
 * terms (patient names, MRNs) travel in the query string.
 */
@Injectable()
export class RequestLoggerMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');

  use(request: Request & { requestId?: string }, response: Response, next: NextFunction) {
    const started = process.hrtime.bigint();
    const path = (request.originalUrl || request.url).split('?')[0];
    response.on('finish', () => {
      const durationMs = Number((process.hrtime.bigint() - started) / 1_000_000n);
      this.logger.log(`${request.method} ${path} ${response.statusCode} ${durationMs}ms req=${request.requestId ?? '-'}`);
    });
    next();
  }
}
