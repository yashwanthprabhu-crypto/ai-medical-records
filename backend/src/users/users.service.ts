import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import * as crypto from 'crypto';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../auth/actor.js';
import { permissionsForRole } from '../auth/roles.js';
import { OrganizationsService } from '../organizations/organizations.service.js';
import { RateLimitService } from '../rate-limit/rate-limit.service.js';
import { MailerService } from './mailer.service.js';
import { User } from './user.entity.js';

export const PASSWORD_RESET_MESSAGE =
  'If an account exists for that email, password reset instructions have been sent.';

export const REGISTRATION_MESSAGE =
  'Check your email to finish creating your account. If you already have an account, we sent sign-in help to that address instead.';

const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

function frontendBaseUrl(): string {
  return (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
}

export type SessionResult = {
  user: { id: number; email: string; role: string; organizationId: number | null };
  token: string;
};

export type RegisterResult =
  | ({ kind: 'session' } & SessionResult)
  | { kind: 'verification'; message: string; developmentVerificationUrl?: string };

/** Development reset links are only shown when NODE_ENV is explicitly development or test. */
export function developmentResetLinksEnabled(): boolean {
  return process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);
  private readonly backgroundTasks = new Set<Promise<void>>();
  /** Hash compared against when the email is unknown, so login timing does not reveal accounts. */
  private readonly dummyPasswordHash: string;

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly jwtService: JwtService,
    private readonly mailer: MailerService,
    private readonly rateLimitService: RateLimitService,
    private readonly auditService: AuditService,
    private readonly organizationsService: OrganizationsService,
  ) {
    this.dummyPasswordHash = this.hashPassword(crypto.randomBytes(16).toString('hex'));
  }

  private hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto
      .pbkdf2Sync(password, salt, 100000, 64, 'sha512')
      .toString('hex');

    return `${salt}:${hash}`;
  }

  private comparePassword(password: string, storedHash: string): boolean {
    const [salt, hash] = storedHash.split(':');
    if (!salt || !hash) return false;

    const computedHash = crypto
      .pbkdf2Sync(password, salt, 100000, 64, 'sha512')
      .toString('hex');

    const expected = Buffer.from(hash);
    const actual = Buffer.from(computedHash);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.userRepository.findOne({ where: { email } });
  }

  async getProfile(id: number) {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) {
      throw new UnauthorizedException('Invalid session');
    }

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      organizationId: user.organizationId,
      organizationName: await this.organizationsService.getOrganizationName(user.organizationId),
      // For the UI only (e.g. hiding clinical fields); the server enforces permissions itself.
      permissions: user.organizationId === null ? [] : [...permissionsForRole(user.role)],
    };
  }

  /**
   * Registration without an invitation never reveals whether the email is
   * already registered: every request gets the same 202 response, and the
   * account-dependent work (lookup, account creation, email) happens after
   * the response in a background task. The owner of the address then either
   * receives a verification link (new or still-unverified account) or a
   * "you already have an account" email. Accounts cannot sign in until the
   * email is verified, and start as `pending` (no access).
   *
   * With an invitation token, the invitation is validated first (it is bound
   * to one email and was issued by an admin), so only someone holding a valid
   * invitation for that exact email can learn whether it is registered. The
   * account is created verified and joins the organization immediately.
   */
  async register(
    email: string,
    password: string,
    invitationToken: string | undefined,
    context: RequestContext,
  ): Promise<RegisterResult> {
    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail || !password || password.length < 10) {
      throw new BadRequestException('Email and password are required, and password must be at least 10 characters long');
    }

    if (invitationToken) {
      const session = await this.registerWithInvitation(normalizedEmail, password, invitationToken, context);
      return { kind: 'session', ...session };
    }

    const devLinks = developmentResetLinksEnabled();
    if (!devLinks && !this.mailer.isConfigured()) {
      // Configuration error: identical for every email address.
      throw new ServiceUnavailableException('Sign-up is temporarily unavailable');
    }

    // Hash up front so the response time does not depend on the account state.
    const passwordHash = this.hashPassword(password);
    const token = crypto.randomBytes(32).toString('hex');
    const verifyUrl = `${frontendBaseUrl()}/verify-email?token=${token}`;
    this.runInBackground(this.processRegistration(normalizedEmail, passwordHash, token, verifyUrl, context));

    return {
      kind: 'verification',
      message: REGISTRATION_MESSAGE,
      ...(devLinks ? { developmentVerificationUrl: verifyUrl } : {}),
    };
  }

  private async registerWithInvitation(
    email: string,
    password: string,
    invitationToken: string,
    context: RequestContext,
  ): Promise<SessionResult> {
    const savedUser = await this.dataSource.transaction(async (manager) => {
      await this.organizationsService.assertInvitationUsable(manager, email, invitationToken);
      const repository = manager.getRepository(User);
      const existing = await repository.findOne({ where: { email } });
      if (existing && existing.emailVerifiedAt !== null) {
        throw new ConflictException('An account already exists for this email. Sign in and enter your invitation code to join.');
      }

      // An unverified account with this email was never confirmed by anyone,
      // so the invited person (whose address the admin vouched for) takes it over.
      const user = existing ?? repository.create({ email, role: 'pending', organizationId: null });
      user.password = this.hashPassword(password);
      user.emailVerifiedAt = Date.now();
      user.emailVerificationTokenHash = null;
      user.emailVerificationExpiresAt = null;
      const saved = await repository.save(user);
      await this.auditService.record(
        {
          action: 'user.register',
          resourceType: 'user',
          resourceId: saved.id,
          context: { ...context, actorUserId: saved.id },
          metadata: { reason: 'invitation' },
        },
        manager,
      );
      return this.organizationsService.acceptInvitationWithManager(manager, saved.id, invitationToken, context);
    });

    return this.createSession(savedUser);
  }

  private async processRegistration(
    email: string,
    passwordHash: string,
    token: string,
    verifyUrl: string,
    context: RequestContext,
  ): Promise<void> {
    try {
      const quota = await this.rateLimitService.hit(
        `register:account:${email}`,
        this.rateLimitService.registerAccountLimit(),
      );
      if (!quota.allowed) {
        this.logger.log('Registration email suppressed by per-account quota');
        return;
      }

      const existing = await this.findByEmail(email);
      if (existing && existing.emailVerifiedAt !== null) {
        // Never touch a verified account. Tell its owner instead.
        await this.auditService.recordBestEffort({
          action: 'user.register',
          resourceType: 'user',
          resourceId: existing.id,
          outcome: 'failure',
          context: { ...context, actorUserId: null, organizationId: existing.organizationId },
          metadata: { reason: 'email_in_use' },
        });
        if (this.mailer.isConfigured()) {
          await this.deliver(existing.id, () => this.mailer.sendAccountExists(email, `${frontendBaseUrl()}/`));
        }
        return;
      }

      const user = await this.dataSource.transaction(async (manager) => {
        const repository = manager.getRepository(User);
        // An unverified account was never confirmed by the address owner, so a
        // new sign-up replaces its password; only the inbox owner can activate it.
        const target = existing ?? repository.create({ email, role: 'pending', organizationId: null });
        target.password = passwordHash;
        target.emailVerificationTokenHash = this.hashToken(token);
        target.emailVerificationExpiresAt = Date.now() + EMAIL_VERIFICATION_TTL_MS;
        const saved = await repository.save(target);
        await this.auditService.record(
          {
            action: 'user.register',
            resourceType: 'user',
            resourceId: saved.id,
            context: { ...context, actorUserId: null },
            metadata: { reason: existing ? 'verification_resent' : 'verification_sent' },
          },
          manager,
        );
        return saved;
      });

      if (this.mailer.isConfigured()) {
        await this.deliver(user.id, () => this.mailer.sendEmailVerification(email, verifyUrl));
      }
    } catch (error) {
      this.logger.error(`Registration processing failed: ${error instanceof Error ? error.name : 'unknown'}`);
    }
  }

  private async deliver(userId: number, send: () => Promise<void>): Promise<void> {
    try {
      await send();
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'unknown';
      this.logger.warn(`Account email delivery failed for user id ${userId} (code ${code})`);
    }
  }

  /** Confirms the email address from a verification link and signs the user in. */
  async verifyEmail(token: string, context: RequestContext): Promise<SessionResult> {
    const user = await this.userRepository.findOne({
      where: { emailVerificationTokenHash: this.hashToken(token) },
    });
    if (!user || !user.emailVerificationExpiresAt || user.emailVerificationExpiresAt <= Date.now()) {
      throw new BadRequestException('This confirmation link is invalid or has expired. Sign up again to get a new one.');
    }

    const saved = await this.dataSource.transaction(async (manager) => {
      user.emailVerifiedAt = Date.now();
      user.emailVerificationTokenHash = null;
      user.emailVerificationExpiresAt = null;
      const updated = await manager.getRepository(User).save(user);
      await this.auditService.record(
        {
          action: 'user.email_verified',
          resourceType: 'user',
          resourceId: user.id,
          context: { ...context, actorUserId: user.id, organizationId: user.organizationId },
        },
        manager,
      );
      return updated;
    });

    return this.createSession(saved);
  }

  private async createSession(user: User): Promise<SessionResult> {
    const token = await this.jwtService.signAsync({
      sub: user.id,
      email: user.email,
      sv: user.sessionVersion ?? 0,
    });
    return {
      user: { id: user.id, email: user.email, role: user.role, organizationId: user.organizationId },
      token,
    };
  }

  async login(email: string, password: string, context: RequestContext) {
    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail || !password) {
      throw new UnauthorizedException('Email and password are required');
    }

    const user = await this.findByEmail(normalizedEmail);
    const isPasswordValid = this.comparePassword(password, user?.password ?? this.dummyPasswordHash);
    if (!user || !isPasswordValid) {
      await this.auditService.recordBestEffort({
        action: 'auth.login',
        resourceType: 'session',
        outcome: 'failure',
        context: { ...context, actorUserId: user?.id ?? null, organizationId: user?.organizationId ?? null },
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.emailVerifiedAt === null) {
      // Only reachable with the correct password, so this reveals nothing new.
      await this.auditService.recordBestEffort({
        action: 'auth.login',
        resourceType: 'session',
        outcome: 'failure',
        context: { ...context, actorUserId: user.id, organizationId: user.organizationId },
        metadata: { reason: 'email_unverified' },
      });
      throw new ForbiddenException(
        'Confirm your email address before signing in. To get a new link, sign up again with the same email.',
      );
    }

    await this.auditService.record({
      action: 'auth.login',
      resourceType: 'session',
      context: { ...context, actorUserId: user.id, organizationId: user.organizationId },
    });

    return this.createSession(user);
  }

  /**
   * Changes the password of a signed-in user. Requires the current password,
   * signs out every other session (sessionVersion + 1) and returns a fresh
   * session for the device that made the change.
   */
  async changePassword(userId: number, currentPassword: string, newPassword: string, context: RequestContext): Promise<SessionResult> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('Invalid session');
    }
    if (!this.comparePassword(currentPassword, user.password)) {
      await this.auditService.recordBestEffort({
        action: 'auth.password_change',
        resourceType: 'user',
        resourceId: user.id,
        outcome: 'failure',
        context: { ...context, actorUserId: user.id, organizationId: user.organizationId },
        metadata: { reason: 'wrong_current_password' },
      });
      throw new BadRequestException('Your current password is incorrect');
    }
    if (currentPassword === newPassword) {
      throw new BadRequestException('Choose a password you are not already using');
    }

    const saved = await this.dataSource.transaction(async (manager) => {
      user.password = this.hashPassword(newPassword);
      user.sessionVersion = (user.sessionVersion ?? 0) + 1;
      user.passwordResetTokenHash = null;
      user.passwordResetExpiresAt = null;
      const updated = await manager.getRepository(User).save(user);
      await this.auditService.record(
        {
          action: 'auth.password_change',
          resourceType: 'user',
          resourceId: user.id,
          context: { ...context, actorUserId: user.id, organizationId: user.organizationId },
        },
        manager,
      );
      return updated;
    });
    return this.createSession(saved);
  }

  async acceptInvitation(userId: number, token: string, context: RequestContext) {
    await this.organizationsService.acceptInvitation(userId, token, context);
    return this.getProfile(userId);
  }

  /**
   * Responds identically (status, body shape, timing) whether or not the
   * account exists. All account-dependent work - lookup, token storage, the
   * per-account quota and SMTP delivery - runs after the response in a
   * background task, and delivery failures are only logged server-side.
   */
  async requestPasswordReset(email: string, context: RequestContext) {
    const devLinks = developmentResetLinksEnabled();
    if (!devLinks && !this.mailer.isConfigured()) {
      // Configuration error: identical for every email address.
      throw new ServiceUnavailableException('Password reset is temporarily unavailable');
    }

    const normalizedEmail = email.trim().toLowerCase();
    const token = crypto.randomBytes(32).toString('hex');
    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
    const resetUrl = `${frontendUrl}/reset-password?token=${token}`;

    this.runInBackground(this.processPasswordReset(normalizedEmail, token, resetUrl, context));

    return {
      message: PASSWORD_RESET_MESSAGE,
      ...(devLinks ? { developmentResetUrl: resetUrl } : {}),
    };
  }

  private async processPasswordReset(email: string, token: string, resetUrl: string, context: RequestContext) {
    try {
      const quota = await this.rateLimitService.hit(
        `forgotPassword:account:${email}`,
        this.rateLimitService.forgotPasswordAccountLimit(),
      );
      if (!quota.allowed) {
        this.logger.log('Password reset request suppressed by per-account quota');
        return;
      }

      const user = await this.findByEmail(email);
      if (!user) {
        return;
      }

      user.passwordResetTokenHash = this.hashToken(token);
      user.passwordResetExpiresAt = Date.now() + 15 * 60 * 1000;
      await this.userRepository.save(user);
      await this.auditService.recordBestEffort({
        action: 'auth.password_reset_request',
        resourceType: 'user',
        resourceId: user.id,
        context: { ...context, actorUserId: user.id, organizationId: user.organizationId },
      });

      if (!this.mailer.isConfigured()) {
        return;
      }

      try {
        await this.mailer.sendPasswordReset(user.email, resetUrl);
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'unknown';
        this.logger.warn(`Password reset email delivery failed for user id ${user.id} (code ${code})`);
        user.passwordResetTokenHash = null;
        user.passwordResetExpiresAt = null;
        await this.userRepository.save(user);
      }
    } catch (error) {
      this.logger.error(`Password reset processing failed: ${error instanceof Error ? error.name : 'unknown'}`);
    }
  }

  private runInBackground(task: Promise<void>) {
    this.backgroundTasks.add(task);
    void task.finally(() => this.backgroundTasks.delete(task));
  }

  /** Waits for queued password-reset work (used by tests and graceful shutdown). */
  async waitForBackgroundTasks(): Promise<void> {
    await Promise.all(this.backgroundTasks);
  }

  async resetPassword(token: string, password: string, context: RequestContext) {
    const user = await this.userRepository.findOne({
      where: { passwordResetTokenHash: this.hashToken(token) },
    });

    if (!user || !user.passwordResetExpiresAt || user.passwordResetExpiresAt <= Date.now()) {
      if (user) {
        user.passwordResetTokenHash = null;
        user.passwordResetExpiresAt = null;
        await this.userRepository.save(user);
      }
      throw new UnauthorizedException('Reset link is invalid or expired');
    }

    await this.dataSource.transaction(async (manager) => {
      user.password = this.hashPassword(password);
      user.passwordResetTokenHash = null;
      user.passwordResetExpiresAt = null;
      // Sign out every existing session for this account.
      user.sessionVersion = (user.sessionVersion ?? 0) + 1;
      // The reset link was delivered to this address, which proves control of it.
      user.emailVerifiedAt ??= Date.now();
      await manager.getRepository(User).save(user);
      await this.auditService.record(
        {
          action: 'auth.password_reset',
          resourceType: 'user',
          resourceId: user.id,
          context: { ...context, actorUserId: user.id, organizationId: user.organizationId },
        },
        manager,
      );
    });

    return { message: 'Password reset. You have been signed out everywhere; sign in with your new password.' };
  }

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }
}
