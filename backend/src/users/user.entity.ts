import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Organization } from '../organizations/organization.entity.js';
import { epochMsColumn } from '../database/database-kind.js';

@Entity()
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  email: string;

  @Column()
  password: string;

  @Column({ type: 'varchar', nullable: true })
  passwordResetTokenHash: string | null = null;

  @Column(epochMsColumn({ nullable: true }))
  passwordResetExpiresAt: number | null = null;

  /** Epoch ms when the owner proved control of the email address; null = cannot sign in yet. */
  @Column(epochMsColumn({ nullable: true }))
  emailVerifiedAt: number | null = null;

  @Column({ type: 'varchar', nullable: true })
  emailVerificationTokenHash: string | null = null;

  @Column(epochMsColumn({ nullable: true }))
  emailVerificationExpiresAt: number | null = null;

  /**
   * Embedded in every session token as `sv`. Incrementing it (e.g. on password
   * reset) invalidates every session issued before the change.
   */
  @Column({ type: 'integer', default: 0 })
  sessionVersion: number;

  /** See auth/roles.ts. New accounts are `pending` (no access) until they accept an invitation. */
  @Column({ default: 'pending' })
  role: string;

  @Index()
  @Column({ type: 'integer', nullable: true })
  organizationId: number | null = null;

  @ManyToOne(() => Organization, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organizationId' })
  organization?: Organization | null;
}
