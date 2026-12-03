import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import {
  normalizeAccount,
  RateLimitExceededException,
  RateLimitService,
  type RateLimitPolicyName,
} from './rate-limit.service.js';

export const RATE_LIMIT_KEY = 'rateLimitPolicy';

/** Applies the named rate-limit policy to a route. */
export const RateLimited = (policy: RateLimitPolicyName) => SetMetadata(RATE_LIMIT_KEY, policy);

/** Global guard (registered before AuthGuard) enforcing @RateLimited routes. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rateLimitService: RateLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const policy = this.reflector.getAllAndOverride<RateLimitPolicyName | undefined>(RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!policy) return true;

    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const ip = request.ip || request.socket?.remoteAddress || 'unknown';
    const body: unknown = request.body;
    const account = normalizeAccount(
      body && typeof body === 'object' ? (body as Record<string, unknown>).email : undefined,
    );

    try {
      await this.rateLimitService.enforce(policy, ip, account);
    } catch (error) {
      if (error instanceof RateLimitExceededException) {
        response.setHeader('Retry-After', String(error.retryAfterSeconds));
      }
      throw error;
    }
    return true;
  }
}
