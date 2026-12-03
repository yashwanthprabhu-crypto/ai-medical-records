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
import type { Visit } from '../visits/visit.entity.js';

@Entity()
@Unique('UQ_doctor_org_code', ['organizationId', 'doctorCode'])
export class Doctor {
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

  @Column()
  doctorCode: string;

  @Column({ nullable: true })
  specialization?: string;

  @Column({ nullable: true })
  hospitalName?: string;

  @Column({ nullable: true })
  phone?: string;

  @Column({ nullable: true })
  email?: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @OneToMany('Visit', (visit: Visit) => visit.doctor)
  visits: Visit[];
}
