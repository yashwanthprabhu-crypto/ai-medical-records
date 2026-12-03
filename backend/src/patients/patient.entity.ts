import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Organization } from '../organizations/organization.entity.js';
import type { Document } from '../documents/document.entity.js';
import type { Visit } from '../visits/visit.entity.js';

@Entity()
@Unique('UQ_patient_org_mrn', ['organizationId', 'patientId'])
export class Patient {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  organizationId: number;

  @ManyToOne(() => Organization, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organizationId' })
  organization?: Organization;

  @Column()
  firstName: string;

  @Column()
  lastName: string;

  /** Human-facing MRN, unique within an organization. */
  @Column()
  patientId: string;

  @Column({ nullable: true })
  email?: string;

  @Column({ nullable: true })
  phone?: string;

  @Column({ type: 'date', nullable: true })
  dateOfBirth?: string;

  @Column({ nullable: true })
  gender?: string;

  @Column({ type: 'text', nullable: true })
  allergies?: string;

  @Column({ type: 'text', nullable: true })
  chronicConditions?: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @OneToMany('Document', (document: Document) => document.patient)
  documents: Document[];

  @OneToMany('Visit', (visit: Visit) => visit.patient)
  visits: Visit[];
}
