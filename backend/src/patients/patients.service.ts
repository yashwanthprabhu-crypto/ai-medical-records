import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { Raw, type DataSource, type EntityManager, type Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import { requireOrganization, type Actor } from '../auth/actor.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { containsTerm, pageOptions, type Page, type PatientListQueryDto } from '../common/list-query.js';
import { CreatePatientDto } from './dto/create-patient.dto.js';
import { UpdatePatientDto } from './dto/update-patient.dto.js';
import { Patient } from './patient.entity.js';

/**
 * Every query is filtered by the caller's organization. Records in other
 * organizations are reported as "not found" so their existence is not revealed.
 */
@Injectable()
export class PatientsService {
  constructor(
    @InjectRepository(Patient)
    private readonly patientRepository: Repository<Patient>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Search matches name, MRN, email or phone (never clinical fields).
   * `departmentId` keeps patients who had at least one visit with a doctor of
   * that department (each patient once).
   */
  async findAll(actor: Actor, query?: PatientListQueryDto): Promise<Page<Patient>> {
    const organizationId = requireOrganization(actor);
    const term = containsTerm(query);
    const base = query?.departmentId ? { organizationId, id: seenInDepartment(organizationId, query.departmentId) } : { organizationId };
    const where = term
      ? [
          { ...base, firstName: term },
          { ...base, lastName: term },
          { ...base, patientId: term },
          { ...base, email: term },
          { ...base, phone: term },
        ]
      : base;
    const [patients, total] = await this.patientRepository.findAndCount({
      where,
      relations: { documents: true, visits: true },
      order: query?.sort === 'name' ? { lastName: 'ASC', firstName: 'ASC', id: 'ASC' } : { id: query?.sort === 'oldest' ? 'ASC' : 'DESC' },
      ...pageOptions(query),
    });
    await this.auditService.record({
      actor,
      action: 'patient.list',
      resourceType: 'patient',
      metadata: { count: patients.length, ...(query?.departmentId ? { departmentId: query.departmentId } : {}) },
    });
    return { items: patients, total };
  }

  async findById(actor: Actor, id: number): Promise<Patient> {
    const organizationId = requireOrganization(actor);
    const patient = await this.patientRepository.findOne({
      where: { id, organizationId },
      relations: { documents: true, visits: true },
    });

    if (!patient) {
      throw new NotFoundException(`Patient with id ${id} not found`);
    }

    await this.auditService.record({ actor, action: 'patient.view', resourceType: 'patient', resourceId: id });
    return patient;
  }

  async create(actor: Actor, createPatientDto: CreatePatientDto): Promise<Patient> {
    const organizationId = requireOrganization(actor);
    try {
      return await this.dataSource.transaction(async (manager) => {
        const repository = manager.getRepository(Patient);
        const patient = await repository.save(repository.create({ ...createPatientDto, organizationId }));
        await this.auditService.record(
          { actor, action: 'patient.create', resourceType: 'patient', resourceId: patient.id },
          manager,
        );
        return patient;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('A patient with this patient ID already exists');
      }
      throw error;
    }
  }

  async update(actor: Actor, id: number, updatePatientDto: UpdatePatientDto): Promise<Patient> {
    const organizationId = requireOrganization(actor);
    try {
      return await this.dataSource.transaction(async (manager) => {
        const patient = await this.findScoped(manager, organizationId, id);
        Object.assign(patient, updatePatientDto, { organizationId });
        const saved = await manager.getRepository(Patient).save(patient);
        await this.auditService.record(
          {
            actor,
            action: 'patient.update',
            resourceType: 'patient',
            resourceId: id,
            metadata: { fields: Object.keys(updatePatientDto) },
          },
          manager,
        );
        return saved;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('A patient with this patient ID already exists');
      }
      throw error;
    }
  }

  async remove(actor: Actor, id: number): Promise<Patient> {
    const organizationId = requireOrganization(actor);
    return this.dataSource.transaction(async (manager) => {
      const patient = await this.findScoped(manager, organizationId, id);
      await manager.getRepository(Patient).remove(patient);
      await this.auditService.record(
        { actor, action: 'patient.delete', resourceType: 'patient', resourceId: id },
        manager,
      );
      return patient;
    });
  }

  private async findScoped(manager: EntityManager, organizationId: number, id: number): Promise<Patient> {
    const patient = await manager.getRepository(Patient).findOne({ where: { id, organizationId } });
    if (!patient) {
      throw new NotFoundException(`Patient with id ${id} not found`);
    }
    return patient;
  }
}

/** Patient id is one of those with a visit to a doctor of the department, within the organization. */
function seenInDepartment(organizationId: number, departmentId: number) {
  return Raw(
    (column) =>
      `${column} IN (SELECT "dept_visit"."patientId" FROM "visit" "dept_visit" INNER JOIN "doctor" "dept_doctor" ON "dept_doctor"."id" = "dept_visit"."doctorId" WHERE "dept_visit"."organizationId" = :departmentOrganizationId AND "dept_doctor"."departmentId" = :departmentId)`,
    { departmentOrganizationId: organizationId, departmentId },
  );
}
