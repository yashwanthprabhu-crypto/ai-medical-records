import {
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';

/** The authenticated caller, resolved from the database on every request. */
export type Actor = {
  userId: number;
  email: string;
  role: string;
  organizationId: number | null;
  requestId?: string;
  ip?: string;
};

/** Request context used for audit entries when there may be no actor (e.g. login). */
export type RequestContext = {
  requestId?: string;
  ip?: string;
};

export type ActorRequest = {
  actor?: Actor;
  requestId?: string;
  ip?: string;
};

/**
 * Returns the caller's organization or refuses the request. Every tenant-scoped
 * service method calls this, so a controller that forgets a permission check
 * still cannot read across organizations.
 */
export function requireOrganization(actor: Actor): number {
  if (!actor || typeof actor.organizationId !== 'number') {
    throw new ForbiddenException('Your account is not a member of an organization');
  }
  return actor.organizationId;
}

export const CurrentActor = createParamDecorator((_data: unknown, context: ExecutionContext): Actor => {
  const request = context.switchToHttp().getRequest<ActorRequest>();
  if (!request.actor) {
    throw new UnauthorizedException('Authentication credentials missing or invalid');
  }
  return request.actor;
});

export const CurrentRequestContext = createParamDecorator(
  (_data: unknown, context: ExecutionContext): RequestContext => {
    const request = context.switchToHttp().getRequest<ActorRequest>();
    return { requestId: request.requestId, ip: request.ip };
  },
);
