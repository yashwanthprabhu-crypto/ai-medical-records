import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import { requireOrganization, type Actor } from '../auth/actor.js';
import { containsTerm, pageOptions, type ListQueryDto, type Page } from '../common/list-query.js';
import { isForeignKeyViolation, isUniqueViolation } from '../common/db-errors.js';
import { CreateDoctorDto } from './dto/create-doctor.dto.js';
import { UpdateDoctorDto } from './dto/update-doctor.dto.js';
import { Doctor } from './doctor.entity.js';

@Injectable()
export class DoctorsService {
  constructor(
    @InjectRepository(Doctor)
    private readonly doctorRepository: Repository<Doctor>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
  ) {}

  /** Search matches name, provider code or specialty. */
  async findAll(actor: Actor, query?: ListQueryDto): Promise<Page<Doctor>> {
    const organizationId = requireOrganization(actor);
    const term = containsTerm(query);
    const where = term
      ? [
          { organizationId, firstName: term },
          { organizationId, lastName: term },
          { organizationId, doctorCode: term },
          { organizationId, specialization: term },
        ]
      : { organizationId };
    const [items, total] = await this.doctorRepository.findAndCount({
      where,
      relations: { visits: true },
      order: query?.sort === 'newest' ? { id: 'DESC' } : query?.sort === 'oldest' ? { id: 'ASC' } : { lastName: 'ASC', firstName: 'ASC', id: 'ASC' },
      ...pageOptions(query),
    });
    return { items, total };
  }

  async findById(actor: Actor, id: number): Promise<Doctor> {
    const organizationId = requireOrganization(actor);
    const doctor = await this.doctorRepository.findOne({
      where: { id, organizationId },
      relations: { visits: true },
    });

    if (!doctor) {
      throw new NotFoundException(`Doctor with id ${id} not found`);
    }

    return doctor;
  }

  async create(actor: Actor, createDoctorDto: CreateDoctorDto): Promise<Doctor> {
    const organizationId = requireOrganization(actor);
    try {
      return await this.dataSource.transaction(async (manager) => {
        const repository = manager.getRepository(Doctor);
        const doctor = await repository.save(repository.create({ ...createDoctorDto, organizationId }));
        await this.auditService.record(
          { actor, action: 'doctor.create', resourceType: 'doctor', resourceId: doctor.id },
          manager,
        );
        return doctor;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('A doctor with this provider ID already exists');
      throw error;
    }
  }

  async update(actor: Actor, id: number, updateDoctorDto: UpdateDoctorDto): Promise<Doctor> {
    const organizationId = requireOrganization(actor);
    try {
      return await this.dataSource.transaction(async (manager) => {
        const doctor = await this.findScoped(manager, organizationId, id);
        Object.assign(doctor, updateDoctorDto, { organizationId });
        const saved = await manager.getRepository(Doctor).save(doctor);
        await this.auditService.record(
          {
            actor,
            action: 'doctor.update',
            resourceType: 'doctor',
            resourceId: id,
            metadata: { fields: Object.keys(updateDoctorDto) },
          },
          manager,
        );
        return saved;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('A doctor with this provider ID already exists');
      throw error;
    }
  }

  async remove(actor: Actor, id: number): Promise<Doctor> {
    const organizationId = requireOrganization(actor);
    try {
      return await this.dataSource.transaction(async (manager) => {
        const doctor = await this.findScoped(manager, organizationId, id);
        await manager.getRepository(Doctor).remove(doctor);
        await this.auditService.record(
          { actor, action: 'doctor.delete', resourceType: 'doctor', resourceId: id },
          manager,
        );
        return doctor;
      });
    } catch (error) {
      if (isForeignKeyViolation(error)) throw new ConflictException('This doctor still has visits and cannot be deleted');
      throw error;
    }
  }

  private async findScoped(manager: EntityManager, organizationId: number, id: number): Promise<Doctor> {
    const doctor = await manager.getRepository(Doctor).findOne({ where: { id, organizationId } });
    if (!doctor) {
      throw new NotFoundException(`Doctor with id ${id} not found`);
    }
    return doctor;
  }
}
