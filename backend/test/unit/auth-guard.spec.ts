/** Unit tests for AuthGuard decisions, using fake handlers and an in-memory user. */
import { ForbiddenException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { describe, expect, it, vi } from 'vitest';
import { AuthGuard } from '../../src/auth/auth.guard.js';
import { AuthenticatedOnly, Public, RequirePermission } from '../../src/auth/public.decorator.js';

const jwt = new JwtService({ secret: 'unit-test-secret-'.padEnd(48, 'x') });

class FakeController {
  @Public()
  open() {}

  @AuthenticatedOnly()
  me() {}

  @RequirePermission('patient:read')
  listPatients() {}

  @RequirePermission('audit:read')
  auditLogs() {}

  undeclared() {}
}

type FakeUser = { id: number; email: string; role: string; organizationId: number | null; sessionVersion: number; emailVerifiedAt: number | null };

function setup(user: FakeUser | null) {
  const audit = { recordBestEffort: vi.fn().mockResolvedValue(undefined) };
  const repository = { findOne: vi.fn().mockResolvedValue(user) };
  const guard = new AuthGuard(jwt, new Reflector(), repository as never, audit as never);
  const run = async (handler: keyof FakeController, token?: string) => {
    const request = { headers: token ? { authorization: `Bearer ${token}` } : {}, method: 'GET' };
    const context = {
      getType: () => 'http',
      getHandler: () => FakeController.prototype[handler],
      getClass: () => FakeController,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return guard.canActivate(context);
  };
  return { run, audit };
}

const nurse: FakeUser = { id: 7, email: 'nurse@example.test', role: 'nurse', organizationId: 1, sessionVersion: 2, emailVerifiedAt: 1 };
const token = (sv: number | undefined, sub = 7) => jwt.signAsync(sv === undefined ? { sub, email: 'x' } : { sub, email: 'x', sv });

describe('AuthGuard', () => {
  it('lets public routes through without a token', async () => {
    await expect(setup(null).run('open')).resolves.toBe(true);
  });

  it('requires a valid token everywhere else', async () => {
    await expect(setup(nurse).run('me')).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(setup(nurse).run('me', 'not-a-jwt')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('denies routes that declare no permission (deny by default) and audits it', async () => {
    const { run, audit } = setup(nurse);
    await expect(run('undeclared', await token(2))).rejects.toBeInstanceOf(ForbiddenException);
    expect(audit.recordBestEffort).toHaveBeenCalledWith(expect.objectContaining({ action: 'access.denied' }));
  });

  it('enforces the role permission matrix', async () => {
    const { run } = setup(nurse);
    await expect(run('listPatients', await token(2))).resolves.toBe(true);
    await expect(run('auditLogs', await token(2))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('denies members without an organization even if the role would allow it', async () => {
    const { run } = setup({ ...nurse, organizationId: null });
    await expect(run('listPatients', await token(2))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects tokens from an older session version (revoked by a password change)', async () => {
    await expect(setup(nurse).run('me', await token(1))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(setup(nurse).run('me', await token(undefined))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(setup({ ...nurse, sessionVersion: 0 }).run('me', await token(undefined))).resolves.toBe(true);
  });

  it('rejects unverified accounts and deleted users', async () => {
    await expect(setup({ ...nurse, emailVerifiedAt: null }).run('me', await token(2))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(setup(null).run('me', await token(2))).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
