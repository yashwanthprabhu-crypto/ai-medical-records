import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager, Repository } from 'typeorm';
import type { Actor, RequestContext } from '../auth/actor.js';
import { AuditLog } from './audit-log.entity.js';

export type AuditOutcome = 'success' | 'denied' | 'failure';

export type AuditEvent = {
  action: string;
  resourceType: string;
  resourceId?: string | number | null;
  outcome?: AuditOutcome;
  /** Authenticated caller. Omit for unauthenticated events such as failed logins. */
  actor?: Actor | null;
  /** Used when there is no actor (or to override the organization). */
  context?: RequestContext & { actorUserId?: number | null; organizationId?: number | null };
  metadata?: Record<string, unknown>;
};

/**
 * Keys that may appear in audit metadata. Everything else is dropped, so a
 * caller cannot accidentally log names, notes, passwords, tokens, emails or
 * document contents.
 */
const METADATA_ALLOWLIST = new Set([
  'count',
  'fields',
  'status',
  'role',
  'previousRole',
  'targetUserId',
  'fileCount',
  'scanStatus',
  'mimeType',
  'sizeBytes',
  'patientId',
  'visitId',
  'doctorId',
  'departmentId',
  'documentIds',
  'reason',
  'permission',
  'method',
  'route',
  'source',
]);

const SAFE_STRING = /^[A-Za-z0-9_.:/\- ]{0,100}$/;

function sanitizeValue(value: unknown): unknown {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return SAFE_STRING.test(value) ? value : '[redacted]';
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item)).filter((item) => item !== undefined);
  }
  return undefined;
}

export function sanitizeAuditMetadata(metadata?: Record<string, unknown>): Record<string, unknown> | null {
  if (!metadata) return null;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (!METADATA_ALLOWLIST.has(key)) continue;
    const clean = sanitizeValue(value);
    if (clean !== undefined) result[key] = clean;
  }
  return Object.keys(result).length > 0 ? result : null;
}

/**
 * Failure policy: audit writes fail closed. If an entry cannot be written the
 * caller receives 503 and, because writes share the caller's transaction,
 * the data change is rolled back. Reads write their entry before data is
 * returned, so unaudited data is never sent. Only `recordBestEffort` (used for
 * access-denied events, where the request is refused anyway) swallows errors.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');

  constructor(
    @InjectRepository(AuditLog)
    private readonly auditRepository: Repository<AuditLog>,
  ) {}

  async record(event: AuditEvent, manager?: EntityManager): Promise<void> {
    const repository = manager ? manager.getRepository(AuditLog) : this.auditRepository;
    const metadata = sanitizeAuditMetadata(event.metadata);
    try {
      await repository.insert({
        occurredAt: new Date(),
        actorUserId: event.actor?.userId ?? event.context?.actorUserId ?? null,
        organizationId: event.context?.organizationId ?? event.actor?.organizationId ?? null,
        action: event.action,
        resourceType: event.resourceType,
        resourceId: event.resourceId === undefined || event.resourceId === null ? null : String(event.resourceId),
        outcome: event.outcome ?? 'success',
        requestId: event.actor?.requestId ?? event.context?.requestId ?? null,
        ipAddress: event.actor?.ip ?? event.context?.ip ?? null,
        metadata: metadata ? JSON.stringify(metadata) : null,
      });
    } catch (error) {
      this.logger.error(
        `Audit write failed for action=${event.action} requestId=${event.actor?.requestId ?? event.context?.requestId ?? 'n/a'}: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      throw new ServiceUnavailableException('The request could not be recorded in the audit log and was not completed');
    }
  }

  async recordBestEffort(event: AuditEvent): Promise<void> {
    try {
      await this.record(event);
    } catch {
      // Already logged in record(); the request is being refused regardless.
    }
  }

  async listForOrganization(organizationId: number, limit: number): Promise<AuditLog[]> {
    return this.auditRepository.find({
      where: { organizationId },
      order: { occurredAt: 'DESC', id: 'DESC' },
      take: limit,
    });
  }
}
