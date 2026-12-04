import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Organization } from './organization.entity.js';
import { epochMsColumn } from '../database/database-kind.js';

/**
 * A single-use, email-bound, expiring invitation to join an organization with a
 * given role. Only the SHA-256 hash of the token is stored.
 */
@Entity()
export class Invitation {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  organizationId: number;

  @ManyToOne(() => Organization, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organizationId' })
  organization?: Organization;

  @Column()
  email: string;

  @Column()
  role: string;

  @Index({ unique: true })
  @Column()
  tokenHash: string;

  @Column(epochMsColumn())
  expiresAt: number;

  @Column({ type: 'integer', nullable: true })
  createdByUserId: number | null = null;

  @Column(epochMsColumn({ nullable: true }))
  acceptedAt: number | null = null;

  @Column({ type: 'integer', nullable: true })
  acceptedByUserId: number | null = null;

  @CreateDateColumn()
  createdAt: Date;
}
