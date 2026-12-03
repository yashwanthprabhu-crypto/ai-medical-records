import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'node:crypto';
import { IsNull, type DataSource, type EntityManager, type Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import { requireOrganization, type Actor, type RequestContext } from '../auth/actor.js';
import { User } from '../users/user.entity.js';
import { Invitation } from './invitation.entity.js';
import { Organization } from './organization.entity.js';

export function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function invitationTtlMs(): number {
  const hours = Number(process.env.INVITATION_TTL_HOURS);
  return (Number.isFinite(hours) && hours > 0 ? hours : 72) * 60 * 60 * 1000;
}

const INVALID_INVITATION = 'This invitation is invalid, expired, or was issued for a different email address';

@Injectable()
export class OrganizationsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Organization) private readonly organizationRepository: Repository<Organization>,
    @InjectRepository(User) private readonly userRepository: Repository<User>,
    private readonly auditService: AuditService,
  ) {}

  async getOrganizationName(organizationId: number | null): Promise<string | null> {
    if (organizationId === null) return null;
    const organization = await this.organizationRepository.findOne({ where: { id: organizationId } });
    return organization?.name ?? null;
  }

  /** Creates an email-bound, single-use invitation. The raw token is returned once and never stored. */
  async createInvitation(actor: Actor, email: string, role: string) {
    const organizationId = requireOrganization(actor);
    const token = randomBytes(32).toString('hex');
    const expiresAt = Date.now() + invitationTtlMs();

    const invitation = await this.dataSource.transaction(async (manager) => {
      const saved = await manager.getRepository(Invitation).save(
        manager.getRepository(Invitation).create({
          organizationId,
          email: email.trim().toLowerCase(),
          role,
          tokenHash: hashInvitationToken(token),
          expiresAt,
          createdByUserId: actor.userId,
        }),
      );
      await this.auditService.record(
        { actor, action: 'invitation.create', resourceType: 'invitation', resourceId: saved.id, metadata: { role } },
        manager,
      );
      return saved;
    });

    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      expiresAt: new Date(expiresAt).toISOString(),
      token,
      inviteUrl: `${frontendUrl}/?invite=${token}`,
    };
  }

  /**
   * Throws unless `token` is an unaccepted, unexpired invitation issued for
   * `email`. Registration calls this before looking the email up, so callers
   * without a valid invitation for that exact email learn nothing about it.
   */
  async assertInvitationUsable(manager: EntityManager, email: string, token: string): Promise<void> {
    const invitation = await manager.getRepository(Invitation).findOne({
      where: { tokenHash: hashInvitationToken(token), acceptedAt: IsNull() },
    });
    if (!invitation || invitation.expiresAt <= Date.now() || invitation.email !== email.trim().toLowerCase()) {
      throw new BadRequestException(INVALID_INVITATION);
    }
  }

  /**
   * Accepts an invitation for `userId` inside the caller's transaction.
   * The conditional UPDATE makes acceptance single-use even under concurrency.
   */
  async acceptInvitationWithManager(
    manager: EntityManager,
    userId: number,
    token: string,
    context: RequestContext,
  ): Promise<User> {
    const invitationRepository = manager.getRepository(Invitation);
    const userRepository = manager.getRepository(User);
    const user = await userRepository.findOne({ where: { id: userId } });
    const invitation = await invitationRepository.findOne({
      where: { tokenHash: hashInvitationToken(token), acceptedAt: IsNull() },
    });

    if (
      !user ||
      !invitation ||
      invitation.expiresAt <= Date.now() ||
      invitation.email !== user.email.trim().toLowerCase()
    ) {
      throw new BadRequestException(INVALID_INVITATION);
    }
    if (user.organizationId !== null && user.organizationId !== invitation.organizationId) {
      throw new BadRequestException('Your account already belongs to another organization');
    }

    const claimed = await invitationRepository
      .createQueryBuilder()
      .update(Invitation)
      .set({ acceptedAt: Date.now(), acceptedByUserId: user.id })
      .where('id = :id AND acceptedAt IS NULL', { id: invitation.id })
      .execute();
    if (claimed.affected !== 1) {
      throw new BadRequestException(INVALID_INVITATION);
    }

    const previousRole = user.role;
    user.organizationId = invitation.organizationId;
    user.role = invitation.role;
    const saved = await userRepository.save(user);

    await this.auditService.record(
      {
        action: 'invitation.accept',
        resourceType: 'user',
        resourceId: user.id,
        context: { ...context, actorUserId: user.id, organizationId: invitation.organizationId },
        metadata: { role: invitation.role, previousRole },
      },
      manager,
    );
    return saved;
  }

  async acceptInvitation(userId: number, token: string, context: RequestContext): Promise<User> {
    return this.dataSource.transaction((manager) =>
      this.acceptInvitationWithManager(manager, userId, token, context),
    );
  }

  async listMembers(actor: Actor) {
    const organizationId = requireOrganization(actor);
    const users = await this.userRepository.find({ where: { organizationId }, order: { id: 'ASC' } });
    return users.map((user) => ({ id: user.id, email: user.email, role: user.role }));
  }

  async updateMemberRole(actor: Actor, userId: number, role: string) {
    const organizationId = requireOrganization(actor);
    if (userId === actor.userId) {
      throw new ForbiddenException('You cannot change your own role');
    }

    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(User);
      const user = await repository.findOne({ where: { id: userId, organizationId } });
      if (!user) {
        throw new NotFoundException(`User with id ${userId} not found`);
      }
      const previousRole = user.role;
      user.role = role;
      const saved = await repository.save(user);
      await this.auditService.record(
        {
          actor,
          action: 'user.role_change',
          resourceType: 'user',
          resourceId: user.id,
          metadata: { role, previousRole, targetUserId: user.id },
        },
        manager,
      );
      return { id: saved.id, email: saved.email, role: saved.role };
    });
  }
}
