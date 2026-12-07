import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Organization } from '../organizations/organization.entity.js';

/** Max length of a department name, after trimming. */
export const DEPARTMENT_NAME_MAX = 100;

/** Lower-cased, trimmed name: the key that makes "Cardiology" and " cardiology " the same department. */
export function normalizeDepartmentName(name: string): string {
  return name.trim().toLowerCase();
}

/** A hospital department, defined by each organization (Cardiology, Pediatrics, ...). */
@Entity()
@Unique('UQ_department_org_name', ['organizationId', 'normalizedName'])
export class Department {
  @PrimaryGeneratedColumn()
  id: number;

  @Index('IDX_department_organizationId')
  @Column()
  organizationId: number;

  @ManyToOne(() => Organization, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organizationId' })
  organization?: Organization;

  @Column()
  name: string;

  @Column()
  normalizedName: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
