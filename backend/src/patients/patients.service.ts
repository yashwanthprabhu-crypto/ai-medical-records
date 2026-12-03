import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import { requireOrganization, type Actor } from '../auth/actor.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { containsTerm, pageOptions, type ListQueryDto, type Page } from '../common/list-query.js';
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

  /** Search matches name, MRN, email or phone (never clinical fields). */
  async findAll(actor: Actor, query?: ListQueryDto): Promise<Page<Patient>> {
    const organizationId = requireOrganization(actor);
    const term = containsTerm(query);
    const where = term
      ? [
          { organizationId, firstName: term },
          { organizationId, lastName: term },
          { organizationId, patientId: term },
          { organizationId, email: term },
          { organizationId, phone: term },
        ]
      : { organizationId };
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
      metadata: { count: patients.length },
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
