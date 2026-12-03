import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Organization } from '../organizations/organization.entity.js';
import { DOCUMENT_STATUSES, type DocumentStatus } from './document-status.js';
import type { Patient } from '../patients/patient.entity.js';
import type { Visit } from '../visits/visit.entity.js';

@Entity()
@Check('CHK_document_status', `"status" IN ('patient_match', 'needs_review', 'saved')`)
export class Document {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  organizationId: number;

  @ManyToOne(() => Organization, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organizationId' })
  organization?: Organization;

  @Column()
  title: string;

  @Column()
  type: string;

  @Column({ nullable: true })
  doctorName?: string;

  @Column({ nullable: true })
  hospitalName?: string;

  @Column({ type: 'date', nullable: true })
  documentDate?: string;

  /** Server-generated storage name inside the intake directory. Never client-supplied. */
  @Column({ nullable: true })
  fileUrl?: string;

  /** Intake workflow state; the database enforces the allowed values with a CHECK constraint. */
  @Column({ type: 'simple-enum', enum: DOCUMENT_STATUSES, default: 'saved' })
  status: DocumentStatus;

  @Column({ nullable: true })
  assignee?: string;

  /** Content type detected from the file signature, not from the browser. */
  @Column({ nullable: true })
  mimeType?: string;

  @Column({ type: 'integer', nullable: true })
  fileSizeBytes?: number;

  /** clean | not_scanned (scanner disabled outside production). Infected or unscanned-in-production files are never stored. */
  @Column({ default: 'not_scanned' })
  scanStatus: string;

  @Column({ type: 'text', nullable: true })
  summary?: string;

  @Column({ type: 'text', nullable: true })
  extractedText?: string;

  @CreateDateColumn()
  createdAt: Date;

  @ManyToOne('Patient', (patient: Patient) => patient.documents, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'patientId' })
  patient?: Patient | null;

  @Column({ type: 'integer', nullable: true })
  patientId?: number | null;

  @ManyToOne('Visit', (visit: Visit) => visit.documents, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'visitId' })
  visit?: Visit | null;

  @Column({ type: 'integer', nullable: true })
  visitId?: number | null;
}
