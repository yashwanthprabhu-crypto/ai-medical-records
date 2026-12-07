import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import { requireOrganization, type Actor } from '../auth/actor.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { Doctor } from '../doctors/doctor.entity.js';
import { Visit } from '../visits/visit.entity.js';
import { Department, normalizeDepartmentName } from './department.entity.js';

export type DepartmentSummary = { id: number; name: string; doctorCount: number; patientCount: number };

const DUPLICATE_MESSAGE = 'A department with this name already exists';
const IN_USE_MESSAGE = "Reassign this department's doctors before deleting it";

@Injectable()
export class DepartmentsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
  ) {}

  /**
   * All departments of the organization, sorted by name, with the number of
   * doctors and of distinct patients who had a visit with one of those doctors.
   */
  async findAll(actor: Actor): Promise<DepartmentSummary[]> {
    const organizationId = requireOrganization(actor);
    const departments = await this.dataSource.getRepository(Department).find({ where: { organizationId } });

    const doctorRows: Array<{ departmentId: number; count: string | number }> = await this.dataSource
      .getRepository(Doctor)
      .createQueryBuilder('doctor')
      .select('doctor.departmentId', 'departmentId')
      .addSelect('COUNT(*)', 'count')
      .where('doctor.organizationId = :organizationId', { organizationId })
      .andWhere('doctor.departmentId IS NOT NULL')
      .groupBy('doctor.departmentId')
      .getRawMany();

    const patientRows: Array<{ departmentId: number; count: string | number }> = await this.dataSource
      .getRepository(Visit)
      .createQueryBuilder('visit')
      .innerJoin('visit.doctor', 'doctor')
      .select('doctor.departmentId', 'departmentId')
      .addSelect('COUNT(DISTINCT visit.patientId)', 'count')
      .where('visit.organizationId = :organizationId', { organizationId })
      .andWhere('doctor.departmentId IS NOT NULL')
      .groupBy('doctor.departmentId')
      .getRawMany();

    const doctorCounts = new Map(doctorRows.map((row) => [Number(row.departmentId), Number(row.count)]));
    const patientCounts = new Map(patientRows.map((row) => [Number(row.departmentId), Number(row.count)]));
    return departments
      .map((department) => ({
        id: department.id,
        name: department.name,
        doctorCount: doctorCounts.get(department.id) ?? 0,
        patientCount: patientCounts.get(department.id) ?? 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id - b.id);
  }

  async create(actor: Actor, name: string): Promise<Department> {
    const organizationId = requireOrganization(actor);
    try {
      return await this.dataSource.transaction(async (manager) => {
        const repository = manager.getRepository(Department);
        const department = await repository.save(
          repository.create({ organizationId, name: name.trim(), normalizedName: normalizeDepartmentName(name) }),
        );
        await this.auditService.record(
          { actor, action: 'department.create', resourceType: 'department', resourceId: department.id },
          manager,
        );
        return department;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE_MESSAGE);
      throw error;
    }
  }

  async update(actor: Actor, id: number, name: string): Promise<Department> {
    const organizationId = requireOrganization(actor);
    try {
      return await this.dataSource.transaction(async (manager) => {
        const department = await this.findScoped(manager, organizationId, id);
        department.name = name.trim();
        department.normalizedName = normalizeDepartmentName(name);
        const saved = await manager.getRepository(Department).save(department);
        await this.auditService.record(
          { actor, action: 'department.update', resourceType: 'department', resourceId: id, metadata: { fields: ['name'] } },
          manager,
        );
        return saved;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE_MESSAGE);
      throw error;
    }
  }

  async remove(actor: Actor, id: number): Promise<Department> {
    const organizationId = requireOrganization(actor);
    return this.dataSource.transaction(async (manager) => {
      const department = await this.findScoped(manager, organizationId, id);
      if (await manager.getRepository(Doctor).exists({ where: { organizationId, departmentId: id } })) {
        throw new ConflictException(IN_USE_MESSAGE);
      }
      await manager.getRepository(Department).remove(department);
      await this.auditService.record(
        { actor, action: 'department.delete', resourceType: 'department', resourceId: id },
        manager,
      );
      return { ...department, id };
    });
  }

  /** Throws 400 unless the department exists in this organization (used when assigning doctors). */
  async assertInOrganization(manager: EntityManager, organizationId: number, departmentId: number): Promise<void> {
    const exists = await manager.getRepository(Department).exists({ where: { id: departmentId, organizationId } });
    if (!exists) throw new BadRequestException('Unknown department');
  }

  private async findScoped(manager: EntityManager, organizationId: number, id: number): Promise<Department> {
    const department = await manager.getRepository(Department).findOne({ where: { id, organizationId } });
    if (!department) throw new NotFoundException(`Department with id ${id} not found`);
    return department;
  }
}
