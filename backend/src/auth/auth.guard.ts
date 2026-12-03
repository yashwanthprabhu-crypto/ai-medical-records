import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import type { Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import { User } from '../users/user.entity.js';
import type { Actor } from './actor.js';
import { AUTHENTICATED_ONLY_KEY, IS_PUBLIC_KEY, PERMISSION_KEY } from './public.decorator.js';
import { roleHasPermission, type Permission } from './roles.js';

export const AUTH_COOKIE_NAME = 'careledger_session';

export type AuthenticatedUser = {
  sub: number;
  email: string;
  /** User.sessionVersion when the token was issued; absent on pre-upgrade tokens (treated as 0). */
  sv?: number;
};

type GuardRequest = Request & { user?: AuthenticatedUser; actor?: Actor; requestId?: string };

/**
 * Global authentication + authorization guard (registered as APP_GUARD).
 *
 * 1. @Public() routes pass through.
 * 2. Otherwise a valid JWT is required, and the user is reloaded from the
 *    database so role or membership changes take effect immediately. The
 *    token's session version must match the user's (password resets revoke
 *    older sessions) and the email must be verified.
 * 3. @RequirePermission(p) routes need an organization member whose role
 *    grants p. @AuthenticatedOnly() routes need only a signed-in user.
 * 4. Any other route is denied (deny by default).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly auditService: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return false;
    }

    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true;
    }

    const request = context.switchToHttp().getRequest<GuardRequest>();
    const token = this.extractToken(request);
    if (!token) {
      throw new UnauthorizedException('Authentication credentials missing or invalid');
    }

    let payload: AuthenticatedUser;
    try {
      payload = await this.jwtService.verifyAsync<AuthenticatedUser>(token);
    } catch {
      throw new UnauthorizedException('Invalid token');
    }
    if (typeof payload?.sub !== 'number') {
      throw new UnauthorizedException('Invalid token');
    }

    const user = await this.userRepository.findOne({ where: { id: payload.sub } });
    const sessionVersion = typeof payload.sv === 'number' ? payload.sv : 0;
    // A password reset increments sessionVersion, revoking every older token.
    if (!user || sessionVersion !== user.sessionVersion || user.emailVerifiedAt === null) {
      throw new UnauthorizedException('Your session has ended. Please sign in again.');
    }

    const actor: Actor = {
      userId: user.id,
      email: user.email,
      role: user.role,
      organizationId: user.organizationId ?? null,
      requestId: request.requestId,
      ip: request.ip,
    };
    request.user = { sub: user.id, email: user.email };
    request.actor = actor;

    const permission = this.reflector.getAllAndOverride<Permission | undefined>(PERMISSION_KEY, targets);
    if (permission) {
      if (actor.organizationId !== null && roleHasPermission(actor.role, permission)) {
        return true;
      }
      await this.deny(actor, request, permission);
    }

    if (this.reflector.getAllAndOverride<boolean>(AUTHENTICATED_ONLY_KEY, targets)) {
      return true;
    }

    await this.deny(actor, request, 'none-declared');
    return false;
  }

  private async deny(actor: Actor, request: GuardRequest, permission: string): Promise<never> {
    await this.auditService.recordBestEffort({
      actor,
      action: 'access.denied',
      resourceType: 'route',
      outcome: 'denied',
      metadata: {
        permission,
        method: request.method,
        route: (request.route as { path?: string } | undefined)?.path ?? 'unknown',
      },
    });
    throw new ForbiddenException('You do not have permission to perform this action');
  }

  private extractToken(request: Request): string | undefined {
    const authHeader = request.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length)
      : undefined;
    const cookieToken = request.headers.cookie
      ?.split(';')
      .map((cookie) => cookie.trim())
      .find((cookie) => cookie.startsWith(`${AUTH_COOKIE_NAME}=`))
      ?.slice(AUTH_COOKIE_NAME.length + 1);
    return bearerToken || cookieToken;
  }
}
