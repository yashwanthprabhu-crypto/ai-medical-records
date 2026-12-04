import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { timestampColumnType } from '../database/database-kind.js';

/**
 * Append-only audit trail. Database triggers (see migration
 * TenancyAuditUploads) reject UPDATE and DELETE, and no API route exposes
 * either operation. There are deliberately no foreign keys so entries survive
 * deletion of the records they describe.
 */
@Entity({ name: 'audit_log' })
@Index('IDX_audit_log_org_time', ['organizationId', 'occurredAt'])
export class AuditLog {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: timestampColumnType() })
  occurredAt: Date;

  @Column({ type: 'integer', nullable: true })
  actorUserId: number | null;

  @Column({ type: 'integer', nullable: true })
  organizationId: number | null;

  @Column()
  action: string;

  @Column()
  resourceType: string;

  @Column({ type: 'varchar', nullable: true })
  resourceId: string | null;

  @Column()
  outcome: string;

  @Column({ type: 'varchar', nullable: true })
  requestId: string | null;

  @Column({ type: 'varchar', nullable: true })
  ipAddress: string | null;

  /** JSON object containing only allowlisted, non-PHI keys. */
  @Column({ type: 'text', nullable: true })
  metadata: string | null;
}
