import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Organization } from '../organizations/organization.entity.js';
import type { Doctor } from '../doctors/doctor.entity.js';
import type { Document } from '../documents/document.entity.js';
import type { Patient } from '../patients/patient.entity.js';

@Entity()
export class Visit {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  organizationId: number;

  @ManyToOne(() => Organization, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organizationId' })
  organization?: Organization;

  @Column({ type: 'date' })
  visitDate: string;

  @Column({ nullable: true })
  reasonForVisit?: string;

  @Column({ type: 'text', nullable: true })
  diagnosis?: string;

  @Column({ type: 'text', nullable: true })
  notes?: string;

  @Column({ nullable: true })
  followUpPlan?: string;

  @CreateDateColumn()
  createdAt: Date;

  @ManyToOne('Patient', (patient: Patient) => patient.visits, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'patientId' })
  patient: Patient;

  @Column()
  patientId: number;

  @ManyToOne('Doctor', (doctor: Doctor) => doctor.visits, {
    nullable: false,
  })
  @JoinColumn({ name: 'doctorId' })
  doctor: Doctor;

  @Column()
  doctorId: number;

  @OneToMany('Document', (document: Document) => document.visit)
  documents: Document[];
}
