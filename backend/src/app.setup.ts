import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { HttpExceptionFilter } from './common/http-exception.filter.js';
import { ResponseTransformInterceptor } from './common/response.interceptor.js';

/**
 * Global pipes, interceptors and filters shared by main.ts and the tests.
 * Guards (rate limiting, then authentication/authorization) are registered as
 * APP_GUARD providers in AppModule.
 */
export function configureApp(app: INestApplication): void {
  const trustProxy = process.env.TRUST_PROXY;
  if (trustProxy) {
    // Only set this when running behind a reverse proxy you control; otherwise
    // clients could spoof X-Forwarded-For and evade per-IP rate limits.
    const numeric = Number(trustProxy);
    (app as NestExpressApplication).set('trust proxy', Number.isInteger(numeric) ? numeric : trustProxy);
  }

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  // Request logging is done once, by RequestLoggerMiddleware (see AppModule).
  app.useGlobalInterceptors(new ResponseTransformInterceptor());
  app.useGlobalFilters(new HttpExceptionFilter());
}
